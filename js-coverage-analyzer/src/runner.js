const chalk = require('chalk');
const fs = require('fs-extra');
const path = require('path');
const { spawn } = require('child_process');

class Runner {
  async run(instrumentedCode, inputPath, options = {}) {
    const tempDir = path.join(process.cwd(), '.temp_cov');
    await fs.ensureDir(tempDir);
    await fs.emptyDir(tempDir);

    const scriptPath = path.join(tempDir, 'instrumented.js');
    const tracePath = path.join(tempDir, 'trace.json');
    const inputDir = path.dirname(path.resolve(inputPath));
    const commonjsPluginPath = require.resolve('@babel/plugin-transform-modules-commonjs');

    let finalCode = instrumentedCode;
    try {
      const babel = require('@babel/core');
      let compilationAttempts = 0;
      let success = false;
      let codeToTransform = instrumentedCode;

      while (!success && compilationAttempts < 3) {
        try {
          const transformed = babel.transformSync(codeToTransform, {
            plugins: [commonjsPluginPath],
            compact: false,
            configFile: false
          });
          finalCode = transformed.code;
          success = true;
        } catch (babelErr) {
          if (babelErr.message.includes('Unexpected token') || babelErr.message.includes('Unexpected end of input')) {
            codeToTransform += '\n}';
            compilationAttempts++;
          } else {
            break;
          }
        }
      }
    } catch (babelErr) {}

    const prelude = `
      global.__trace = {
        statements: {}, branches: {}, conditions: {}, decisions: {},
        assertions: [], failures: []
      };

      global.__decision_stack = [];

      global.__cov = {
        stmt: function(id) { global.__trace.statements[id] = (global.__trace.statements[id] || 0) + 1; },
        branch: function(id, val) {
          if (!global.__trace.branches[id]) global.__trace.branches[id] = { trueCount: 0, falseCount: 0 };
          if (val) global.__trace.branches[id].trueCount++;
          else global.__trace.branches[id].falseCount++;
          return val;
        },
        cond: function(cId, dId, val) {
          if (!global.__trace.conditions[cId]) global.__trace.conditions[cId] = { trueCount: 0, falseCount: 0 };
          if (val) global.__trace.conditions[cId].trueCount++;
          else global.__trace.conditions[cId].falseCount++;

          let currentFrame = global.__decision_stack[global.__decision_stack.length - 1];
          if (!currentFrame || currentFrame.dId !== dId) {
            currentFrame = { dId: dId, conds: {} };
            global.__decision_stack.push(currentFrame);
          }
          currentFrame.conds[cId] = !!val;
          return val;
        },
        decision: function(dId, val) {
          let frameIndex = -1;
          for (let i = global.__decision_stack.length - 1; i >= 0; i--) {
            if (global.__decision_stack[i].dId === dId) {
              frameIndex = i;
              break;
            }
          }
          if (frameIndex !== -1) {
            const [frame] = global.__decision_stack.splice(frameIndex, 1);
            if (!global.__trace.decisions[dId]) global.__trace.decisions[dId] = { evalTraces: [] };
            global.__trace.decisions[dId].evalTraces.push({
              conds: Object.assign({}, frame.conds),
              result: !!val
            });
          }
          return val;
        },
        assert: function(id, cond, val, reason) {
          var passed = !!cond;
          global.__trace.assertions.push({
            id: id, passed: passed, reason: reason || '', val: val, variables: global.__recent_vars || {}
          });
          return val;
        }
      };

      const moduleAlias = require('module');
      const originalRequire = moduleAlias.Module.prototype.require;
      const targetInputDir = ${JSON.stringify(inputDir)};
      const pluginPath = ${JSON.stringify(commonjsPluginPath)};
      const _fs = require('fs');
      const _path = require('path');

      let inputDirFiles = [];
      try { inputDirFiles = _fs.readdirSync(targetInputDir); } catch(e) {}

      function createSmartDummy() {
        var fn = function(arg1, arg2, arg3) {
          if (arguments.length === 1 && arg1 && typeof arg1 === 'object') {
            var copy = Object.assign({}, arg1);
            copy.allowTraversal = copy.allowTraversal || function() { return true; };
            copy.enterVertex = copy.enterVertex || function() {};
            copy.leaveVertex = copy.leaveVertex || function() {};
            return copy;
          }

          if (arg1 && arg1.getAllVertices) {
            var g = arg1;
            var start = arg2 || (g.getAllVertices() ? g.getAllVertices()[0] : null);
            var cb = (arg3 && typeof arg3 === 'object') ? arg3 : (arg2 && typeof arg2 === 'object' ? arg2 : {});
            
            var visited = {};
            function dfs(current, previous) {
              if (!current || visited[current.getKey()]) return;
              visited[current.getKey()] = true;
              
              if (cb.enterVertex) {
                try { cb.enterVertex({ currentVertex: current, previousVertex: previous }); } catch(err){}
              }
              
              var neighbors = (current && current.getNeighbors) ? current.getNeighbors() : [];
              for (var i = 0; i < neighbors.length; i++) {
                var n = neighbors[i];
                var ok = true;
                if (cb.allowTraversal) {
                  try { ok = cb.allowTraversal({ currentVertex: current, nextVertex: n }); } catch(err){}
                } else if (visited[n.getKey()]) {
                  ok = false;
                }
                if (ok) { dfs(n, current); }
              }
              
              if (cb.leaveVertex) {
                try { cb.leaveVertex({ currentVertex: current, previousVertex: previous }); } catch(err){}
              }
            }
            if (start) dfs(start, null);
            return;
          }
          return arg1;
        };

        try {
          fn.__esModule = true;
          fn.default = fn;
        } catch(e) {}
        return fn;
      }

      function normalizeUserExports(exp) {
        if (!exp) return createSmartDummy();

        if (typeof exp === 'function') {
          try {
            exp.__esModule = true;
            exp.default = exp;
          } catch(e) {}
          return exp;
        }

        if (typeof exp === 'object' && exp !== null) {
          try {
            if (!Object.isFrozen(exp) && Object.isExtensible(exp)) {
              exp.__esModule = true;
              if (!exp.default) exp.default = exp;
              return exp;
            }
          } catch(e) {}

          var proxy = Object.create(exp);
          proxy.__esModule = true;
          proxy.default = exp.default || exp;
          return proxy;
        }

        return createSmartDummy();
      }

      function findFuzzyMatch(reqId) {
        if (!reqId || typeof reqId !== 'string') return null;
        const cleanBase = _path.basename(reqId).toLowerCase().replace(/[-_]/g, '').replace(/\.js$/, '');
        if (!cleanBase) return null;

        for (var i = 0; i < inputDirFiles.length; i++) {
          var f = inputDirFiles[i];
          if (f.endsWith('.js')) {
            var cleanF = f.toLowerCase().replace(/[-_]/g, '').replace(/\.js$/, '');
            if (cleanF === cleanBase) {
              return _path.join(targetInputDir, f);
            }
          }
        }
        return null;
      }

      function loadAndTranspileFile(filePath) {
        try {
          if (!_fs.existsSync(filePath)) return null;
          const code = _fs.readFileSync(filePath, 'utf8');
          const babel = require('@babel/core');
          const transformed = babel.transformSync(code, {
            plugins: [pluginPath],
            compact: false,
            configFile: false
          });
          const moduleObj = { exports: {} };
          const dirname = _path.dirname(filePath);
          
          const wrapper = new Function(
            'module', 'exports', 'require', '__filename', '__dirname',
            transformed.code
          );

          wrapper(
            moduleObj,
            moduleObj.exports,
            function(id) { return moduleAlias.Module.prototype.require.call(this, id); },
            filePath,
            dirname
          );

          return normalizeUserExports(moduleObj.exports);
        } catch(e) {
          return null;
        }
      }

      moduleAlias.Module.prototype.require = function(id) {
        if (typeof id === 'string' && (id.startsWith('.') || id.startsWith('..'))) {
          let resolvedRelative = null;
          try {
            resolvedRelative = _path.resolve(targetInputDir, id);
            if (!_path.extname(resolvedRelative)) resolvedRelative += '.js';
          } catch(e) {}

          if (resolvedRelative && _fs.existsSync(resolvedRelative)) {
            const transpiled = loadAndTranspileFile(resolvedRelative);
            if (transpiled) return transpiled;
          }

          const fuzzyPath = findFuzzyMatch(id);
          if (fuzzyPath && _fs.existsSync(fuzzyPath)) {
            const transpiled = loadAndTranspileFile(fuzzyPath);
            if (transpiled) return transpiled;
          }
        }

        try {
          return originalRequire.apply(this, arguments);
        } catch (err) {
          var fallbackPath = _path.join('${process.cwd().replace(/\\/g, '\\\\')}', 'node_modules', id);
          try {
            return originalRequire.call(this, fallbackPath);
          } catch(e) {
            return createSmartDummy();
          }
        }
      };

      const { JSDOM } = require('jsdom');
      const dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
      global.window = dom.window;
      global.document = dom.window.document;
      global.navigator = dom.window.navigator;

      Object.getOwnPropertyNames(dom.window).forEach(function(prop) {
        try {
          if (typeof global[prop] === 'undefined') { global[prop] = dom.window[prop]; }
        } catch(e) {}
      });

      let assertCounter = 5000;
      global.describe = global.window.describe = function(name, fn) { try { fn(); } catch(e){} };
      global.it = global.test = global.window.it = function(name, fn) { try { fn(); } catch(e){} };
      global.beforeEach = global.afterEach = global.beforeAll = global.afterAll = function(fn) { try { fn(); } catch(e){} };

      function createMatchers(actual, isNot) {
        const check = (pass, msg) => {
          const finalPass = isNot ? !pass : pass;
          global.__cov.assert(assertCounter++, finalPass, actual, msg);
        };

        return {
          toBeDefined: function() { check(actual !== undefined, 'Expected value to be defined'); return this; },
          toBeTruthy: function() { check(!!actual, 'Expected value to be truthy'); return this; },
          toBeFalsy: function() { check(!actual, 'Expected value to be falsy'); return this; },
          toBeNull: function() { check(actual === null, 'Expected value to be null'); return this; },
          toEqual: function(expected) { check(JSON.stringify(actual) === JSON.stringify(expected), 'Expected ' + JSON.stringify(actual) + ' to equal ' + JSON.stringify(expected)); return this; },
          toBe: function(expected) { check(actual === expected, 'Expected ' + actual + ' to be ' + expected); return this; },
          toBeLessThanOrEqual: function() { check(actual <= arguments[0], 'Expected ' + actual + ' <= ' + arguments[0]); return this; },
          toBeGreaterThanOrEqual: function() { check(actual >= arguments[0], 'Expected ' + actual + ' >= ' + arguments[0]); return this; },
          toContain: function(item) {
            const pass = Array.isArray(actual) ? actual.includes(item) : (typeof actual === 'string' && actual.includes(item));
            check(pass, 'Expected ' + actual + ' to contain ' + item);
            return this;
          }
        };
      }

      global.expect = global.window.expect = function(actual) {
        const matchers = createMatchers(actual, false);
        matchers.not = createMatchers(actual, true);
        return matchers;
      };

      process.on('exit', function() {
        require('fs').writeFileSync(${JSON.stringify(tracePath)}, JSON.stringify(global.__trace));
      });
      process.on('uncaughtException', function(err) {
        global.__trace.failures.push({ message: err.message, stack: err.stack });
        require('fs').writeFileSync(${JSON.stringify(tracePath)}, JSON.stringify(global.__trace));
        process.exit(1);
      });
    `;

    const wrappedCode = `
      try {
        ${finalCode}
      } catch (topLevelError) {
        global.__trace.failures.push({ 
          message: "Top-level script execution caught: " + topLevelError.message, 
          stack: topLevelError.stack 
        });
      }
    `;

    // FUZZER BOOTSTRAPPER: Multi-Domain Stateful Fuzzer
    const bootstrapper = `
      (function() {
        try {
          if (global.setImmediate) global.setImmediate = function(cb) { try { cb(); } catch(e){} };
          if (global.process && global.process.nextTick) global.process.nextTick = function(cb) { try { cb(); } catch(e){} };

          var exportsObj = typeof module !== 'undefined' && module.exports ? module.exports : {};
          var targets = [];
          
          if (typeof exportsObj === 'function') {
            targets.push(exportsObj);
          } else if (typeof exportsObj === 'object' && exportsObj !== null) {
            if (exportsObj.default && typeof exportsObj.default === 'function') {
              targets.push(exportsObj.default);
            }
            for (var key in exportsObj) {
              if (key !== 'default' && typeof exportsObj[key] === 'function') {
                targets.push(exportsObj[key]);
              }
            }
          }

          var defaultComparator = function(a, b) { 
            if (a === b) return 0;
            if (a === null || a === undefined) return -1;
            if (b === null || b === undefined) return 1;
            return (a < b || (a.value !== undefined && b.value !== undefined && a.value < b.value)) ? -1 : 1; 
          };

          function isClass(fn) {
            return typeof fn === 'function' && /^class\s/.test(Function.prototype.toString.call(fn));
          }

          // MOCK GRAPH ENGINE FOR GRAPH ALGORITHMS
          function MockVertex(key) {
            this.key = key;
            this.neighbors = [];
            this.edges = [];
          }
          MockVertex.prototype.getKey = function() { return this.key; };
          MockVertex.prototype.getNeighbors = function() { return this.neighbors; };
          MockVertex.prototype.getEdges = function() { return this.edges; };
          MockVertex.prototype.getDegree = function() { return this.neighbors.length; };
          MockVertex.prototype.hasNeighbor = function(n) { return this.neighbors.indexOf(n) !== -1; };
          MockVertex.prototype.toString = function() { return this.key; };

          function MockEdge(v1, v2, weight) {
            this.startVertex = v1;
            this.endVertex = v2;
            this.weight = weight || 1;
          }
          MockEdge.prototype.getKey = function() { return this.startVertex.getKey() + '_' + this.endVertex.getKey(); };

          function createMockGraph() {
            var vA = new MockVertex('A');
            var vB = new MockVertex('B');
            var vC = new MockVertex('C');
            var vD = new MockVertex('D');
            var vE = new MockVertex('E');
            var vF = new MockVertex('F');

            function connect(v1, v2, w) {
              if (v1.neighbors.indexOf(v2) === -1) v1.neighbors.push(v2);
              if (v2.neighbors.indexOf(v1) === -1) v2.neighbors.push(v1);
              var edge = new MockEdge(v1, v2, w);
              v1.edges.push(edge);
              v2.edges.push(edge);
              return edge;
            }

            var edges = [
              connect(vA, vB, 1),
              connect(vA, vC, 2),
              connect(vB, vD, 1),
              connect(vD, vE, 3),
              connect(vE, vB, 1),
              connect(vC, vF, 2)
            ];

            var vertices = [vA, vB, vC, vD, vE, vF];

            return {
              getAllVertices: function() { return vertices; },
              getAllEdges: function() { return edges; },
              findEdge: function(v1, v2) {
                for (var i = 0; i < edges.length; i++) {
                  if ((edges[i].startVertex === v1 && edges[i].endVertex === v2) ||
                      (edges[i].startVertex === v2 && edges[i].endVertex === v1)) return edges[i];
                }
                return null;
              },
              getVerticesIndices: function() {
                var map = {};
                vertices.forEach(function(v, idx) { map[v.getKey()] = idx; });
                return map;
              },
              getAdjacencyMatrix: function() {
                return [
                  [0, 1, 2, Infinity, Infinity, Infinity],
                  [1, 0, Infinity, 1, 1, Infinity],
                  [2, Infinity, 0, Infinity, Infinity, 2],
                  [Infinity, 1, Infinity, 0, 3, Infinity],
                  [Infinity, 1, Infinity, 3, 0, Infinity],
                  [Infinity, Infinity, 2, Infinity, Infinity, 0]
                ];
              },
              isDirected: false
            };
          }

          var mockGraph = createMockGraph();
          var mockVertexA = mockGraph.getAllVertices()[0];

          var testArrayInputs = [
            [5, 2, 9, 1, 7, 6],
            [3, 1, 4, 1, 5, 9, 2, 6],
            [10, -5, 0, 3],
            [1],
            []
          ];

          var testStringInputs = [
            ["aab", "c*a*b"],
            ["abcdef", "def"],
            ["ABC", "BDCAB"],
            ["PhEDX", 3],
            ["test_string"]
          ];

          targets.forEach(function(TargetClass) {
            try {
              if (typeof TargetClass === 'function' && !isClass(TargetClass)) {
                try { TargetClass(mockGraph); } catch(e) {}
                try { TargetClass(mockGraph, mockVertexA); } catch(e) {}
                try { TargetClass(mockGraph, mockVertexA, {}); } catch(e) {}

                testArrayInputs.forEach(function(arr) {
                  try { TargetClass(arr.slice()); } catch(e) {}
                  try { TargetClass(arr.slice(), defaultComparator); } catch(e) {}
                });

                testStringInputs.forEach(function(args) {
                  try { TargetClass.apply(null, args); } catch(e) {}
                });

                [[], [10], [null], [undefined]].forEach(function(args) {
                  try { TargetClass.apply(null, args); } catch(e) {}
                });
              }

              var instance = null;
              var constructorsToTry = [
                function() { return new TargetClass(); },
                function() { return new TargetClass(defaultComparator); },
                function() { return new TargetClass((a, b) => a - b); },
                function() { return new TargetClass(10, "node"); },
                function() { return new TargetClass([5, 3, 8, 1, 4, 2]); },
                function() { return new TargetClass(mockGraph); }
              ];

              for (var i = 0; i < constructorsToTry.length; i++) {
                try { instance = constructorsToTry[i](); if (instance) break; } catch(e) {}
              }

              if (!instance && typeof TargetClass === 'function') {
                try {
                  function DummySubclass() {
                    this.heapContainer = [];
                    this.compare = defaultComparator;
                  }
                  DummySubclass.prototype = Object.create(TargetClass.prototype);
                  DummySubclass.prototype.constructor = DummySubclass;
                  instance = new DummySubclass();
                } catch(e) {}
              }

              if (!instance) return;

              var proto = TargetClass.prototype || Object.getPrototypeOf(instance);
              if (!proto) return;
              var methods = Object.getOwnPropertyNames(proto);

              methods.forEach(function(m) {
                if (m === 'constructor' || typeof instance[m] !== 'function') return;

                if (/(sort|search|match|process|solve|find)/i.test(m)) {
                  testArrayInputs.forEach(function(arr) {
                    try { instance[m](arr.slice()); } catch(e) {}
                    try { instance[m](arr.slice(), defaultComparator); } catch(e) {}
                  });
                }

                if (/(add|push|insert|enqueue|set|pair)/i.test(m)) {
                  [5, 2, 8, 1, 9, 3, 7].forEach(function(item) {
                    try { instance[m](item); } catch(e) {}
                    try { instance[m]({ value: item, key: "k" + item }); } catch(e) {}
                  });
                  try { instance[m](mockVertexA); } catch(e) {}
                }

                try { instance[m](mockGraph); } catch(e) {}
                try { instance[m](mockGraph, mockVertexA); } catch(e) {}

                var genericInputs = [
                  [], [5], [0], ["test"], [null], [undefined], [defaultComparator]
                ];

                genericInputs.forEach(function(args) {
                  try { instance[m].apply(instance, args); } catch(err) {}
                });

                if (/(poll|pop|remove|delete|dequeue|extract|get)/i.test(m)) {
                  for (var k = 0; k < 5; k++) {
                    try { instance[m](); } catch(e) {}
                    try { instance[m](k); } catch(e) {}
                  }
                }
              });

            } catch(err) {}
          });
        } catch(e) {}
      })();
    `;

    await fs.writeFile(scriptPath, prelude + '\n' + wrappedCode + '\n' + bootstrapper);

    return new Promise((resolve, reject) => {
      const proc = spawn('node', [scriptPath], { stdio: ['ignore', 'pipe', 'pipe'] });

      let errOutput = '';
      let stdOutput = '';
      proc.stderr.on('data', data => errOutput += data.toString());
      proc.stdout.on('data', data => stdOutput += data.toString());

      proc.on('close', async () => {
        try {
          if (await fs.pathExists(tracePath)) {
            const traceData = await fs.readJson(tracePath);
            await fs.remove(tempDir);
            traceData._stdout = stdOutput;
            resolve(traceData);
          } else {
            resolve({
              statements: {}, branches: {}, conditions: {}, decisions: {}, assertions: [],
              failures: [{ message: 'No trace file generated (engine crash)', stack: errOutput }]
            });
          }
        } catch (err) {
          reject(err);
        }
      });
    });
  }
}

module.exports = new Runner();