// Setup JSDOM before Jalangi intercepts require
var JSDOM = require('jsdom').JSDOM;
var dom = new JSDOM('<!DOCTYPE html><html><head></head><body><div id="app"></div></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true
});

global.window = dom.window;
global.document = dom.window.document;
global.navigator = dom.window.navigator;
global.localStorage = dom.window.localStorage;
global.sessionStorage = dom.window.sessionStorage;

Object.getOwnPropertyNames(dom.window).forEach(function(prop) {
  try {
    if (typeof global[prop] === 'undefined') {
      global[prop] = dom.window[prop];
    }
  } catch (e) {}
});

(function (sandbox) {
  let recentVariables = {};

  function MyAnalysis() {
    this.read = function (iid, name, val, isGlobal, isScriptLocal) {
      if (!isGlobal && name !== 'console' && name !== 'require' && name !== 'module' && name !== 'exports' && name !== '__cov') {
        recentVariables[name] = val;
        global.__recent_vars = { ...recentVariables };
      }
      return { result: val };
    };

    this.write = function (iid, name, val, lhs, isGlobal, isScriptLocal) {
      if (!isGlobal && name !== '__cov') {
        recentVariables[name] = val;
        global.__recent_vars = { ...recentVariables };
      }
      return { result: val };
    };

    this.invokeFunPre = function (iid, f, base, args, isConstructor, isMethod, functionIid, functionName) {
      // Safely intercept __cov.assert or any assertion invocation to capture current runtime scope
      if ((base && base === global.__cov) || (f && (f.name === 'assert' || functionName === 'assert'))) {
        const cond = args[1];
        
        // If assertion fails or is being checked, synchronize recent variable state globally
        if (!cond) {
          global.__recent_vars = { ...recentVariables };
        }
      }
      return { f: f, base: base, args: args, skip: false };
    };
  }

  // Safely assign to Jalangi sandbox instance J$
  if (typeof sandbox !== 'undefined') {
    sandbox.analysis = new MyAnalysis();
  }
})(typeof J$ !== 'undefined' ? J$ : this);