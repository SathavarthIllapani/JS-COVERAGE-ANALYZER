const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const t = require('@babel/types');
const generator = require('@babel/generator').default;

class Instrumenter {
  instrument(code) {
    const ast = parser.parse(code, {
      sourceType: 'unambiguous',
      plugins: []
    });

    const astInfo = {
      statements: {},
      branches: {},
      conditions: {},
      decisions: {},
      assertions: {}
    };

    let stmtId = 1, branchId = 1, condId = 1, decisionId = 1, assertId = 1;

    const addLoc = (map, id, path, extra = {}) => {
      map[id] = { id, line: path.node.loc ? path.node.loc.start.line : 0, ...extra };
    };

    const getCode = (node) => generator(node).code;

    const wrapBranch = (id, exprNode) => t.callExpression(
      t.memberExpression(t.identifier('__cov'), t.identifier('branch')),
      [t.numericLiteral(id), exprNode]
    );

    const wrapCond = (cId, dId, exprNode) => t.callExpression(
      t.memberExpression(t.identifier('__cov'), t.identifier('cond')),
      [t.numericLiteral(cId), t.numericLiteral(dId), exprNode]
    );

    const wrapDecision = (dId, exprNode) => t.callExpression(
      t.memberExpression(t.identifier('__cov'), t.identifier('decision')),
      [t.numericLiteral(dId), exprNode]
    );

    // Pass 1: Decisions and Logical Expressions
    traverse(ast, {
      LogicalExpression(path) {
        if (path.node._isDecisionTracked || path.parentPath.isLogicalExpression()) return;
        
        const dId = decisionId++;
        const decisionCode = getCode(path.node);
        path.node._originalExpression = decisionCode;
        path.node._isDecisionTracked = true;
        const conditions = [];

        path.traverse({
          Expression(innerPath) {
            if (innerPath.isLogicalExpression()) return;
            if (innerPath.parentPath.isLogicalExpression()) {
              const cId = condId++;
              conditions.push(cId);
              addLoc(astInfo.conditions, cId, innerPath, { original: getCode(innerPath.node) });
              innerPath.replaceWith(wrapCond(cId, dId, innerPath.node));
              innerPath.skip();
            }
          }
        });

        addLoc(astInfo.decisions, dId, path, { expression: decisionCode, conditions });
        path.replaceWith(wrapDecision(dId, path.node));
        path.skip();
      },

      IfStatement(path) {
        const testPath = path.get('test');
        if (testPath.node._isDecisionTracked) return;

        if (!testPath.isLogicalExpression() && !testPath.isCallExpression()) {
          const dId = decisionId++;
          const cId = condId++;
          const exprCode = getCode(testPath.node);
          testPath.node._originalExpression = exprCode;
          testPath.node._isDecisionTracked = true;

          addLoc(astInfo.conditions, cId, testPath, { original: exprCode });
          addLoc(astInfo.decisions, dId, testPath, { expression: exprCode, conditions: [cId] });
          testPath.replaceWith(wrapDecision(dId, wrapCond(cId, dId, testPath.node)));
        }
      }
    });

    // Pass 2: Statements, Branches, and Division-by-Zero
    traverse(ast, {
      Statement(path) {
        if (path.node._isCovTracker) return;
        if (path.isBlockStatement() || path.isEmptyStatement()) return;
        if (path.isImportDeclaration() || path.isExportDeclaration()) return;
        if (path.parentPath.isExportDefaultDeclaration() || path.parentPath.isExportNamedDeclaration()) return;

        if (!path.parentPath.isBlockStatement() && !path.parentPath.isProgram()) {
          path.replaceWith(t.blockStatement([path.node]));
          return;
        }

        const sId = stmtId++;
        addLoc(astInfo.statements, sId, path, { code: getCode(path.node) });
        const tracker = t.expressionStatement(
          t.callExpression(
            t.memberExpression(t.identifier('__cov'), t.identifier('stmt')),
            [t.numericLiteral(sId)]
          )
        );
        tracker._isCovTracker = true;
        path.insertBefore(tracker);
      },

      IfStatement(path) {
        if (path.node.test._isBranchTracked) return;
        const bId = branchId++;
        const origExpr = path.node.test._originalExpression || getCode(path.node.test);
        addLoc(astInfo.branches, bId, path, { expression: origExpr });
        const replacement = wrapBranch(bId, path.node.test);
        replacement._isBranchTracked = true;
        path.get('test').replaceWith(replacement);
      },

      ConditionalExpression(path) {
        if (path.node.test._isBranchTracked) return;
        const bId = branchId++;
        const origExpr = path.node.test._originalExpression || getCode(path.node.test);
        addLoc(astInfo.branches, bId, path, { expression: origExpr });
        const replacement = wrapBranch(bId, path.node.test);
        replacement._isBranchTracked = true;
        path.get('test').replaceWith(replacement);
      },

      WhileStatement(path) {
        if (path.node.test._isBranchTracked) return;
        const bId = branchId++;
        const origExpr = path.node.test._originalExpression || getCode(path.node.test);
        addLoc(astInfo.branches, bId, path, { expression: origExpr });
        const replacement = wrapBranch(bId, path.node.test);
        replacement._isBranchTracked = true;
        path.get('test').replaceWith(replacement);
      },

      BinaryExpression(path) {
        if (path.node.operator === '/') {
          const aId = assertId++;
          const reason = 'Division by zero';
          const exprCode = getCode(path.node.right) + ' !== 0';
          addLoc(astInfo.assertions, aId, path, { expression: exprCode, reason });
          const assertCall = t.callExpression(
            t.memberExpression(t.identifier('__cov'), t.identifier('assert')),
            [
              t.numericLiteral(aId),
              t.binaryExpression('!==', path.node.right, t.numericLiteral(0)),
              path.node.right,
              t.stringLiteral(reason)
            ]
          );
          path.get('right').replaceWith(assertCall);
        }
      }
    });

    const generatedCode = generator(ast).code;
    const babel = require('@babel/core');
    const transpiled = babel.transformSync(generatedCode, {
      presets: [['@babel/preset-env', { targets: { node: 'current' } }]],
      sourceType: 'unambiguous'
    });

    return { instrumentedCode: transpiled.code, astInfo };
  }

  generateMutatedCode(code, targetType, targetLine, targetOpIndex) {
    const ast = parser.parse(code, { sourceType: 'unambiguous' });
    let opCount = 0;

    const mutationMap = {
      '===': '!==', '!==': '===',
      '==':  '!=',  '!=':  '==',
      '>':   '<=',  '<=':  '>',
      '<':   '>=',  '>=':  '<',
      '+':   '-',   '-':   '+',
      '*':   '/',   '/':   '*',
      '%':   '*'    
    };

    traverse(ast, {
      BinaryExpression(path) {
        const line = path.node.loc ? path.node.loc.start.line : 0;
        if (line === targetLine && path.node.operator === targetType) {
          if (opCount === targetOpIndex) {
            const newOp = mutationMap[path.node.operator];
            if (newOp) { path.node.operator = newOp; }
          }
          opCount++;
        }
      }
    });

    const generated = generator(ast).code;
    const babel = require('@babel/core');
    return babel.transformSync(generated, {
      presets: [['@babel/preset-env', { targets: { node: 'current' } }]],
      sourceType: 'unambiguous'
    }).code;
  }
}

module.exports = new Instrumenter();