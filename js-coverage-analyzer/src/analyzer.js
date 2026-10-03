class Analyzer {
  analyze(astInfo, trace, assertionsMap) {
    const startTime = process.hrtime();

    const data = {
      statements: { total: 0, covered: 0, details: [] },
      branches: { total: 0, covered: 0, details: [] },
      conditions: { total: 0, covered: 0, details: [] },
      decisions: { total: 0, covered: 0, details: [], mcdcScore: 0 },
      assertions: { created: 0, passed: 0, failed: 0, details: [] },
      failures: trace.failures || []
    };

    // 1. Statements Tracking
    const stmts = astInfo.statements || {};
    for (const [id, info] of Object.entries(stmts)) {
      data.statements.total++;
      const hits = (trace.statements && trace.statements[id]) || 0;
      if (hits > 0) data.statements.covered++;
      data.statements.details.push({ ...info, hits, covered: hits > 0 });
    }

    // 2. Branches Tracking
    const branches = astInfo.branches || {};
    for (const [id, info] of Object.entries(branches)) {
      data.branches.total += 2; // True and False paths
      const t = (trace.branches && trace.branches[id]) || { trueCount: 0, falseCount: 0 };
      if (t.trueCount > 0) data.branches.covered++;
      if (t.falseCount > 0) data.branches.covered++;
      data.branches.details.push({
        id,
        line: info.line,
        expression: info.expression,
        trueExecuted: t.trueCount > 0,
        falseExecuted: t.falseCount > 0,
        coverage: (t.trueCount > 0 ? 50 : 0) + (t.falseCount > 0 ? 50 : 0)
      });
    }

    // 3. Conditions Tracking
    const conditions = astInfo.conditions || {};
    for (const [id, info] of Object.entries(conditions)) {
      data.conditions.total += 2;
      const t = (trace.conditions && trace.conditions[id]) || { trueCount: 0, falseCount: 0 };
      if (t.trueCount > 0) data.conditions.covered++;
      if (t.falseCount > 0) data.conditions.covered++;
      data.conditions.details.push({
        id,
        line: info.line,
        original: info.original,
        trueCount: t.trueCount,
        falseCount: t.falseCount,
        covered: (t.trueCount > 0 && t.falseCount > 0)
      });
    }

    // 4. Precision MC/DC Matrix Evaluation
    const decisions = astInfo.decisions || {};
    let totalMcdcConditions = 0;
    let coveredMcdcConditions = 0;

    for (const [id, info] of Object.entries(decisions)) {
      data.decisions.total++;
      const evals = (trace.decisions && trace.decisions[id]) ? trace.decisions[id].evalTraces : [];
      const condsInDec = info.conditions || [];
      const mcdcResults = {};

      for (const cId of condsInDec) {
        mcdcResults[cId] = false;
        totalMcdcConditions++;
      }

      // Check evaluation pairs
      for (let i = 0; i < evals.length; i++) {
        for (let j = i + 1; j < evals.length; j++) {
          const e1 = evals[i];
          const e2 = evals[j];

          if (e1.result !== e2.result) {
            for (const cId of condsInDec) {
              if (mcdcResults[cId]) continue;

              // Ensure target condition evaluates to opposing truth values in both traces
              if (e1.conds[cId] !== undefined && e2.conds[cId] !== undefined && e1.conds[cId] !== e2.conds[cId]) {
                let independent = true;

                for (const otherCId of condsInDec) {
                  if (otherCId === cId) continue;

                  const val1 = e1.conds[otherCId];
                  const val2 = e2.conds[otherCId];

                  // FIXED: Handle short-circuiting. If evaluated in both, values must match.
                  if (val1 !== undefined && val2 !== undefined) {
                    if (val1 !== val2) {
                      independent = false;
                      break;
                    }
                  }
                }

                if (independent) {
                  mcdcResults[cId] = true;
                  coveredMcdcConditions++;
                }
              }
            }
          }
        }
      }

      let decisionCovered = false;
      const trueResult = evals.some(e => e.result === true);
      const falseResult = evals.some(e => e.result === false);
      if (trueResult && falseResult) {
        decisionCovered = true;
        data.decisions.covered++;
      }

      data.decisions.details.push({
        id,
        expression: info.expression,
        conditions: condsInDec,
        evals,
        mcdcResults,
        covered: decisionCovered
      });
    }

    data.decisions.mcdcScore = totalMcdcConditions === 0 ? 100 : (coveredMcdcConditions / totalMcdcConditions) * 100;

    // 5. Assertions Tracking (Static AST + Dynamic Runner Assertions)
    const allAssertsInfo = astInfo.assertions || {};
    const traceAsserts = trace.assertions || [];
    
    const uniqueAsserts = {};
    for (const ta of traceAsserts) {
      if (!uniqueAsserts[ta.id]) {
        uniqueAsserts[ta.id] = { ...ta };
      } else if (!ta.passed) {
        uniqueAsserts[ta.id].passed = false;
        uniqueAsserts[ta.id].reason = ta.reason;
        uniqueAsserts[ta.id].variables = ta.variables;
      }
    }

    // Process static instrumentation assertions
    const processedIds = new Set();
    for (const [idStr, info] of Object.entries(allAssertsInfo)) {
      const id = parseInt(idStr, 10);
      processedIds.add(id);
      const ta = uniqueAsserts[id];

      if (ta) {
        data.assertions.details.push({
          ...ta,
          line: info.line || 'Unknown',
          expression: info.expression || ta.reason
        });
      } else {
        data.assertions.details.push({
          id,
          line: info.line || 'Unknown',
          expression: info.expression || 'Unknown',
          passed: null,
          reason: info.reason || 'Unreached',
          variables: {}
        });
      }
    }

    // FIXED: Capture dynamic expect() assertions executed by the runner
    for (const [idStr, ta] of Object.entries(uniqueAsserts)) {
      const id = parseInt(idStr, 10);
      if (!processedIds.has(id)) {
        data.assertions.details.push({
          ...ta,
          line: ta.line || 'Dynamic',
          expression: ta.reason || 'expect() assertion'
        });
      }
    }

    data.assertions.created = data.assertions.details.length;
    data.assertions.passed = 0;
    data.assertions.failed = 0;

    data.assertions.details.forEach(a => {
      if (a.passed === true) data.assertions.passed++;
      else if (a.passed === false) data.assertions.failed++;
    });

    // Execution time & metrics computation
    const execTime = process.hrtime(startTime);
    data.executionTimeSec = (execTime[0] + execTime[1] / 1e9).toFixed(4);

    const pct = (cov, tot) => tot === 0 ? '100.00' : ((cov / tot) * 100).toFixed(2);

    data.statementCoverage = pct(data.statements.covered, data.statements.total);
    data.branchCoverage = pct(data.branches.covered, data.branches.total);
    data.conditionCoverage = pct(data.conditions.covered, data.conditions.total);
    data.decisionCoverage = pct(data.decisions.covered, data.decisions.total);
    data.mcdcCoverage = data.decisions.mcdcScore.toFixed(2);
    data.assertionsCreated = data.assertions.created;
    data.assertionsPassed = data.assertions.passed;
    data.assertionsFailed = data.assertions.failed;
    data.failuresDetected = data.assertions.failed + data.failures.length;
    data.runtimeExceptions = data.failures.length;

    return data;
  }
}

module.exports = new Analyzer();