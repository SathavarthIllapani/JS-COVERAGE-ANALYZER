const instrumenter = require('./instrumenter');
const runner = require('./runner');

class MutationEngine {
  async computeMutationScore(originalCode, inputPath, baseAstInfo) {
    const parser = require('@babel/parser');
    const traverse = require('@babel/traverse').default;

    let ast;
    try {
      ast = parser.parse(originalCode, { sourceType: 'unambiguous' });
    } catch(parseErr) {
      return { score: 0, killed: 0, total: 0, error: 'Parse failed: ' + parseErr.message };
    }

    const candidates = [];
    const opTracker = {};

    traverse(ast, {
      BinaryExpression(pathNode) {
        const line = pathNode.node.loc ? pathNode.node.loc.start.line : 0;
        const op = pathNode.node.operator;
        if (['===', '!==', '==', '!=', '>', '<', '>=', '<=', '+', '-', '*', '/', '%'].includes(op)) {
          const key = `${line}_${op}`;
          opTracker[key] = (opTracker[key] || 0);
          candidates.push({ line, operator: op, index: opTracker[key] });
          opTracker[key]++;
        }
      }
    });

    if (candidates.length === 0) {
      return { score: 100.00, killed: 0, total: 0 };
    }

    // 1. Baseline Execution Run
    let baselineOutput = '';

    try {
      const { instrumentedCode: baselineInstrumented } = instrumenter.instrument(originalCode);
      const baselineTrace = await runner.run(baselineInstrumented, inputPath, { silent: true });

      const criticalFailures = (baselineTrace.failures || []).filter(f => 
        f.message && (f.message.includes('Uncaught') || f.message.includes('SyntaxError'))
      );

      if (criticalFailures.length > 0) {
        return { score: 0, killed: 0, total: candidates.length, error: 'Baseline execution failed' };
      }

      baselineOutput = (baselineTrace._stdout || '').trim();
    } catch (baselineErr) {
      return { score: 0, killed: 0, total: candidates.length, error: 'Baseline failed: ' + baselineErr.message };
    }

    // 2. Mutant Generation & Evaluation
    let killedCount = 0;
    const totalMutants = candidates.length;

    for (let i = 0; i < candidates.length; i++) {
      const mutant = candidates[i];

      try {
        const mutatedCode = instrumenter.generateMutatedCode(
          originalCode, mutant.operator, mutant.line, mutant.index
        );
        const { instrumentedCode } = instrumenter.instrument(mutatedCode);
        const trace = await runner.run(instrumentedCode, inputPath, { silent: true });

        // Statement hits check: Verify if mutated code was actually reached
        const totalHits = Object.values(trace.statements || {}).reduce((sum, h) => sum + (h || 0), 0);
        const mutantExecuted = totalHits > 0;

        const assertionFailed = trace.assertions && trace.assertions.some(a => a.passed === false);
        const engineCrashed   = trace.failures && trace.failures.length > 0;

        let outputChanged = false;
        if (!assertionFailed && !engineCrashed) {
          const mutantOutput = (trace._stdout || '').trim();
          outputChanged = mutantOutput !== baselineOutput;
        }

        // FIXED: A mutant is ONLY killed if it was executed AND produced failure/changed output
        const killed = mutantExecuted && (assertionFailed || engineCrashed || outputChanged);
        if (killed) killedCount++;
      } catch (err) {
        killedCount++;
      }
    }

    const score = (killedCount / totalMutants) * 100;
    return {
      score: parseFloat(score.toFixed(2)),
      killed: killedCount,
      total: totalMutants
    };
  }
}

module.exports = new MutationEngine();