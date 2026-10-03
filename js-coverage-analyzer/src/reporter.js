const fs = require('fs-extra');
const path = require('path');

class Reporter {
  async generate(reportDir, data, inputFileName, sourceFilePath) {
    data.mutationScore = data.mutationScore !== undefined ? data.mutationScore : '0.00';

    // 1. Generate text reports
    await this.generateTextReports(reportDir, data, inputFileName);

    // 2. Generate enhanced visual HTML report
    await this.generateHtmlReport(reportDir, data, inputFileName, sourceFilePath);

    return data;
  }

  async generateTextReports(reportDir, data, inputFileName) {
    const stmts = (data.statements && data.statements.details) || [];
    const branches = (data.branches && data.branches.details) || [];
    const conds = (data.conditions && data.conditions.details) || [];
    const decisions = (data.decisions && data.decisions.details) || [];
    const asserts = (data.assertions && data.assertions.details) || [];
    const failures = data.failures || [];

    // 1. coverage.txt
    let covTxt = `Statement Coverage: ${data.statementCoverage}%\n`;
    covTxt += `Branch Coverage: ${data.branchCoverage}%\n`;
    covTxt += `Condition Coverage: ${data.conditionCoverage}%\n`;
    covTxt += `Decision Coverage: ${data.decisionCoverage}%\n`;
    covTxt += `MC/DC Coverage: ${data.mcdcCoverage}%\n`;
    covTxt += `Mutation Score: ${data.mutationScore}%\n\n`;
    
    covTxt += `Executed statements:\n`;
    stmts.filter(s => s.covered).forEach(s => covTxt += `- L${s.line}: ${s.code}\n`);
    covTxt += `\nUnexecuted statements:\n`;
    stmts.filter(s => !s.covered).forEach(s => covTxt += `- L${s.line}: ${s.code}\n`);
    
    covTxt += `\nCovered branches:\n`;
    branches.filter(b => b.coverage === 100).forEach(b => covTxt += `- L${b.line}: ${b.expression}\n`);
    covTxt += `\nUncovered branches:\n`;
    branches.filter(b => b.coverage < 100).forEach(b => covTxt += `- L${b.line}: ${b.expression}\n`);
    await fs.writeFile(path.join(reportDir, 'coverage.txt'), covTxt);

    // 2. branches.txt
    let bTxt = '';
    branches.forEach(b => {
      bTxt += `Branch ID: ${b.id}\nSource line: ${b.line}\nBranch expression: ${b.expression}\n`;
      bTxt += `True path executed: ${b.trueExecuted}\nFalse path executed: ${b.falseExecuted}\n`;
      bTxt += `Reachability: ${b.trueExecuted || b.falseExecuted ? 'Reached' : 'Unreached'}\n`;
      bTxt += `Coverage status: ${b.coverage}%\n\n`;
    });
    await fs.writeFile(path.join(reportDir, 'branches.txt'), bTxt);

    // 3. conditions.txt
    let cTxt = '';
    conds.forEach(c => {
      cTxt += `Condition ID: ${c.id}\nSource line: ${c.line}\nOriginal expression: ${c.original}\n`;
      cTxt += `True evaluation count: ${c.trueCount}\nFalse evaluation count: ${c.falseCount}\n`;
      cTxt += `Coverage status: ${c.covered ? '100%' : 'Incomplete'}\n\n`;
    });
    await fs.writeFile(path.join(reportDir, 'conditions.txt'), cTxt);

    // 4. mcdc.txt
    let mTxt = '';
    decisions.forEach(d => {
      mTxt += `Decision ID: ${d.id}\nDecision expression: ${d.expression}\n`;
      mTxt += `Atomic conditions: ${(d.conditions || []).join(', ')}\n`;
      mTxt += `Truth table:\n`;
      (d.evals || []).forEach((e, i) => {
        mTxt += `  E${i+1}: conds={`;
        mTxt += Object.entries(e.conds || {}).map(([k, v]) => `C${k}:${v}`).join(', ');
        mTxt += `} => ${e.result}\n`;
      });
      mTxt += `Independent effect of every condition:\n`;
      let mcdcScore = 0;
      (d.conditions || []).forEach(c => {
        const achieved = d.mcdcResults && d.mcdcResults[c];
        mTxt += `  Condition ${c}: ${achieved ? 'Achieved' : 'Not achieved'}\n`;
        if (achieved) mcdcScore++;
      });
      const condLen = (d.conditions || []).length;
      mTxt += `Overall MC/DC score: ${condLen ? ((mcdcScore / condLen)*100).toFixed(2) : 100}%\n\n`;
    });
    await fs.writeFile(path.join(reportDir, 'mcdc.txt'), mTxt);

    // 5. assertions.txt
    let aTxt = '';
    asserts.forEach(a => {
      aTxt += `Assertion ${a.id}\nLine: ${a.line}\nExpression: ${a.expression}\n`;
      aTxt += `Status: ${a.passed === true ? 'PASS' : (a.passed === false ? 'FAIL' : 'UNREACHED')}\n`;
      if (a.passed === false) {
        aTxt += `Reason: ${a.reason}\nRuntime variable values: ${JSON.stringify(a.variables || {})}\n`;
      }
      aTxt += `\n`;
    });
    await fs.writeFile(path.join(reportDir, 'assertions.txt'), aTxt);

    // 6. failures.txt
    let fTxt = '';
    asserts.filter(a => a.passed === false).forEach(a => {
      fTxt += `Assertion Failure: Assertion ${a.id}\nLine: ${a.line}\nExpression: ${a.expression}\nMessage: ${a.reason}\nValues: ${JSON.stringify(a.variables || {})}\n\n`;
    });
    failures.forEach(f => {
      fTxt += `Runtime Exception:\nMessage: ${f.message}\nStack: ${f.stack}\n\n`;
    });
    await fs.writeFile(path.join(reportDir, 'failures.txt'), fTxt);

    // 7. summary.txt
    let sTxt = `Input file: ${inputFileName}\nExecution time: ${data.executionTimeSec} sec\n`;
    sTxt += `Total statements: ${data.statements ? data.statements.total : 0}\nCovered statements: ${data.statements ? data.statements.covered : 0}\n`;
    sTxt += `Total branches: ${data.branches ? data.branches.total : 0}\nCovered branches: ${data.branches ? data.branches.covered : 0}\n`;
    sTxt += `Total conditions: ${data.conditions ? data.conditions.total : 0}\nCovered conditions: ${data.conditions ? data.conditions.covered : 0}\n`;
    sTxt += `MC/DC score: ${data.mcdcCoverage}%\n`;
    sTxt += `Mutation Score: ${data.mutationScore}%\n`;
    sTxt += `Assertions created: ${data.assertionsCreated || 0}\nAssertions passed: ${data.assertionsPassed || 0}\n`;
    sTxt += `Assertions failed: ${data.assertionsFailed || 0}\nRuntime failures: ${data.runtimeExceptions || 0}\n`;
    sTxt += `Overall coverage summary:\nStmt: ${data.statementCoverage}%, Branch: ${data.branchCoverage}%, Cond: ${data.conditionCoverage}%, Decision: ${data.decisionCoverage}%, MC/DC: ${data.mcdcCoverage}%\n`;
    await fs.writeFile(path.join(reportDir, 'summary.txt'), sTxt);
  }

  async generateHtmlReport(reportDir, data, inputFileName, sourceFilePath) {
    // Map statements and branches per line for precise visual metrics
    const statementMap = {};
    ((data.statements && data.statements.details) || []).forEach(s => {
      if (!statementMap[s.line]) statementMap[s.line] = [];
      statementMap[s.line].push(s);
    });

    const branchMap = {};
    ((data.branches && data.branches.details) || []).forEach(b => {
      if (!branchMap[b.line]) branchMap[b.line] = [];
      branchMap[b.line].push(b);
    });

    // FIXED: Multi-fallback file reader to prevent missing source code view
    let originalCodeLines = [];
    const candidatePaths = [
      sourceFilePath,
      path.resolve(process.cwd(), inputFileName),
      path.resolve(__dirname, '..', inputFileName)
    ].filter(Boolean);

    let loadSuccess = false;
    for (const p of candidatePaths) {
      try {
        if (await fs.pathExists(p)) {
          const srcCode = await fs.readFile(p, 'utf8');
          originalCodeLines = srcCode.split('\n');
          loadSuccess = true;
          break;
        }
      } catch (e) {}
    }

    if (!loadSuccess) {
      originalCodeLines = ["// Source code file resolution failed. Specified file could not be read directly from disk."];
    }

    const statementPct = parseFloat(data.statementCoverage || 0);
    const branchPct = parseFloat(data.branchCoverage || 0);
    const conditionPct = parseFloat(data.conditionCoverage || 0);
    const decisionPct = parseFloat(data.decisionCoverage || 0);
    const mcdcPct = parseFloat(data.mcdcCoverage || 0);
    const mutationScore = parseFloat(data.mutationScore || 0);

    const strokeDash = (pct) => 314.16 - (314.16 * pct) / 100;

    let htmlContent = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Coverage Analytics - ${inputFileName}</title>
  <style>
    :root {
      --bg-primary: #0f172a;
      --bg-secondary: #1e293b;
      --accent-green: #10b981;
      --accent-blue: #3b82f6;
      --accent-purple: #8b5cf6;
      --accent-orange: #f59e0b;
      --accent-pink: #ec4899;
      --accent-teal: #14b8a6;
      --accent-red: #ef4444;
      --accent-yellow: #eab308;
      --text-main: #f8fafc;
      --text-muted: #94a3b8;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background-color: var(--bg-primary);
      color: var(--text-main);
      padding: 2rem;
      opacity: 0;
      animation: fadeIn 0.5s ease forwards;
    }

    @keyframes fadeIn { to { opacity: 1; } }

    header {
      margin-bottom: 2rem;
      border-bottom: 1px solid #334155;
      padding-bottom: 1.2rem;
    }
    header h1 { font-size: 2rem; font-weight: 700; margin-bottom: 0.4rem; }
    header p { color: var(--text-muted); font-size: 0.95rem; }

    .metrics-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 1.2rem;
      margin-bottom: 2rem;
    }

    .metric-card {
      background-color: var(--bg-secondary);
      border-radius: 12px;
      padding: 1.2rem 1rem;
      display: flex;
      flex-direction: column;
      align-items: center;
      box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.2);
      transition: transform 0.2s ease;
    }
    .metric-card:hover { transform: translateY(-3px); }

    .circle-svg { transform: rotate(-90deg); margin-bottom: 0.5rem; }
    .circle-bg { fill: none; stroke: #334155; stroke-width: 7; }
    .circle-progress {
      fill: none;
      stroke-width: 7;
      stroke-linecap: round;
      stroke-dasharray: 314.16;
      animation: progressAnim 1s ease forwards;
    }

    @keyframes progressAnim { from { stroke-dashoffset: 314.16; } }

    .metric-val {
      font-size: 1.4rem;
      font-weight: 700;
      margin-top: -5rem;
      margin-bottom: 3.2rem;
      z-index: 2;
    }
    .metric-label { font-size: 0.8rem; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; }

    .panels-container {
      display: grid;
      grid-template-columns: 2fr 1fr;
      gap: 1.2rem;
      margin-bottom: 2rem;
    }
    @media (max-width: 900px) { .panels-container { grid-template-columns: 1fr; } }

    .panel {
      background-color: var(--bg-secondary);
      border-radius: 12px;
      padding: 1.2rem;
    }
    .panel h2 { font-size: 1.1rem; margin-bottom: 1rem; border-bottom: 1px solid #334155; padding-bottom: 0.4rem; }

    .details-table { width: 100%; border-collapse: collapse; }
    .details-table td { padding: 0.6rem 0; border-bottom: 1px solid #334155; font-size: 0.9rem; }
    .details-table tr:last-child td { border: none; }
    .details-table td:first-child { color: var(--text-muted); }
    .details-table td:last-child { font-family: monospace; text-align: right; font-weight: 600; }

    .badge { padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.75rem; font-weight: 700; text-transform: uppercase; }
    .badge.pass { background-color: rgba(16, 185, 129, 0.2); color: var(--accent-green); }
    .badge.fail { background-color: rgba(239, 68, 68, 0.2); color: var(--accent-red); }
    .badge.branch { background-color: rgba(234, 179, 8, 0.2); color: var(--accent-yellow); margin-left: 0.5rem; font-size: 0.7rem; }

    .code-container {
      background-color: #0b0f19;
      border-radius: 12px;
      border: 1px solid #334155;
      overflow: hidden;
      margin-top: 1.5rem;
    }
    .code-toolbar {
      background-color: #1e293b;
      padding: 0.8rem 1.2rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1px solid #334155;
    }
    .filter-btn {
      background: #334155;
      color: #f8fafc;
      border: none;
      padding: 0.3rem 0.7rem;
      border-radius: 4px;
      font-size: 0.8rem;
      cursor: pointer;
      margin-left: 0.4rem;
    }
    .filter-btn:hover { background: #475569; }

    .code-body { max-height: 800px; overflow: auto; background-color: #070a12; }
    .code-table { width: 100%; border-collapse: collapse; font-family: 'Fira Code', Consolas, Monaco, monospace; font-size: 0.88rem; line-height: 1.5; }
    .line-row td { padding: 0; }
    .num-col { width: 55px; text-align: right; padding-right: 1rem; color: #475569; user-select: none; border-right: 1px solid #1e293b; background: #0b0f19; }
    .txt-col { padding-left: 1rem; white-space: pre; }
    
    .line-row.covered { background: rgba(16, 185, 129, 0.12); border-left: 4px solid var(--accent-green); }
    .line-row.partial { background: rgba(234, 179, 8, 0.15); border-left: 4px solid var(--accent-yellow); }
    .line-row.uncovered { background: rgba(239, 68, 68, 0.12); border-left: 4px solid var(--accent-red); }
    .line-row.neutral { border-left: 4px solid transparent; }
  </style>
</head>
<body>

  <header>
    <h1>Coverage Visual Analytics</h1>
    <p>Target File Component: <strong>${inputFileName}</strong> | Benchmark: <strong>${data.executionTimeSec} sec</strong></p>
  </header>

  <main class="metrics-grid">
    <div class="metric-card">
      <svg class="circle-svg" width="120" height="120">
        <circle class="circle-bg" cx="60" cy="60" r="50"></circle>
        <circle class="circle-progress" cx="60" cy="60" r="50" stroke="var(--accent-blue)" stroke-dashoffset="${strokeDash(statementPct)}"></circle>
      </svg>
      <div class="metric-val">${statementPct}%</div>
      <div class="metric-label">Statement</div>
    </div>

    <div class="metric-card">
      <svg class="circle-svg" width="120" height="120">
        <circle class="circle-bg" cx="60" cy="60" r="50"></circle>
        <circle class="circle-progress" cx="60" cy="60" r="50" stroke="var(--accent-green)" stroke-dashoffset="${strokeDash(branchPct)}"></circle>
      </svg>
      <div class="metric-val">${branchPct}%</div>
      <div class="metric-label">Branch</div>
    </div>

    <div class="metric-card">
      <svg class="circle-svg" width="120" height="120">
        <circle class="circle-bg" cx="60" cy="60" r="50"></circle>
        <circle class="circle-progress" cx="60" cy="60" r="50" stroke="var(--accent-purple)" stroke-dashoffset="${strokeDash(conditionPct)}"></circle>
      </svg>
      <div class="metric-val">${conditionPct}%</div>
      <div class="metric-label">Condition</div>
    </div>

    <div class="metric-card">
      <svg class="circle-svg" width="120" height="120">
        <circle class="circle-bg" cx="60" cy="60" r="50"></circle>
        <circle class="circle-progress" cx="60" cy="60" r="50" stroke="var(--accent-orange)" stroke-dashoffset="${strokeDash(decisionPct)}"></circle>
      </svg>
      <div class="metric-val">${decisionPct}%</div>
      <div class="metric-label">Decision</div>
    </div>

    <div class="metric-card">
      <svg class="circle-svg" width="120" height="120">
        <circle class="circle-bg" cx="60" cy="60" r="50"></circle>
        <circle class="circle-progress" cx="60" cy="60" r="50" stroke="var(--accent-pink)" stroke-dashoffset="${strokeDash(mcdcPct)}"></circle>
      </svg>
      <div class="metric-val">${mcdcPct}%</div>
      <div class="metric-label">MC/DC</div>
    </div>

    <div class="metric-card">
      <svg class="circle-svg" width="120" height="120">
        <circle class="circle-bg" cx="60" cy="60" r="50"></circle>
        <circle class="circle-progress" cx="60" cy="60" r="50" stroke="var(--accent-teal)" stroke-dashoffset="${strokeDash(mutationScore)}"></circle>
      </svg>
      <div class="metric-val">${mutationScore}%</div>
      <div class="metric-label">Mutation Score</div>
    </div>
  </main>

  <div class="panels-container">
    <section class="panel">
      <h2>Execution Summary Metadata</h2>
      <table class="details-table">
        <tr><td>Total Statements Synthesized</td><td>${data.statements ? data.statements.total : 0}</td></tr>
        <tr><td>Covered Statements</td><td>${data.statements ? data.statements.covered : 0}</td></tr>
        <tr><td>Total Logical Branch Paths</td><td>${data.branches ? data.branches.total : 0}</td></tr>
        <tr><td>Total Evaluated Conditions</td><td>${data.conditions ? data.conditions.total : 0}</td></tr>
        <tr><td>Runtime Engine Exceptions</td><td>${data.runtimeExceptions || 0}</td></tr>
      </table>
    </section>

    <section class="panel">
      <h2>Assertion Monitor</h2>
      <table class="details-table">
        <tr><td>Assertions Tracked</td><td>${data.assertionsCreated || 0}</td></tr>
        <tr><td>Passed Gates</td><td><span class="badge pass">${data.assertionsPassed || 0}</span></td></tr>
        <tr><td>Failed Violations</td><td><span class="badge ${(data.assertionsFailed || 0) > 0 ? 'fail' : 'pass'}">${data.assertionsFailed || 0}</span></td></tr>
      </table>
    </section>
  </div>

  <section class="code-container">
    <div class="code-toolbar">
      <span>Interactive Target Source Coverage Matrix</span>
      <div>
        <button class="filter-btn" onclick="filterLines('all')">Show All</button>
        <button class="filter-btn" onclick="filterLines('covered')">Covered</button>
        <button class="filter-btn" onclick="filterLines('partial')">Partial Branches</button>
        <button class="filter-btn" onclick="filterLines('uncovered')">Uncovered</button>
      </div>
    </div>
    <div class="code-body">
      <table class="code-table" id="codeMatrix">
  `;

    originalCodeLines.forEach((lineText, index) => {
      const lineNum = index + 1;
      const statementsOnLine = statementMap[lineNum] || [];
      const branchesOnLine = branchMap[lineNum] || [];
      
      let lineClass = 'neutral';
      let branchBadge = '';

      if (statementsOnLine.length > 0) {
        const anyStmtCovered = statementsOnLine.some(s => s.covered);
        
        if (anyStmtCovered) {
          // Check if branches on this line were only partially hit
          if (branchesOnLine.length > 0) {
            const fullyCoveredBranches = branchesOnLine.filter(b => b.coverage === 100).length;
            if (fullyCoveredBranches < branchesOnLine.length) {
              lineClass = 'partial';
              branchBadge = `<span class="badge branch">Branch ${fullyCoveredBranches}/${branchesOnLine.length}</span>`;
            } else {
              lineClass = 'covered';
            }
          } else {
            lineClass = 'covered';
          }
        } else {
          lineClass = 'uncovered';
        }
      }

      const safeText = lineText.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

      htmlContent += `        <tr class="line-row ${lineClass}" data-type="${lineClass}"><td class="num-col">${lineNum}</td><td class="txt-col">${safeText}${branchBadge}</td></tr>\n`;
    });

    htmlContent += `
      </table>
    </div>
  </section>

  <script>
    function filterLines(type) {
      const rows = document.querySelectorAll('#codeMatrix .line-row');
      rows.forEach(row => {
        if (type === 'all') {
          row.style.display = '';
        } else {
          row.style.display = row.getAttribute('data-type') === type ? '' : 'none';
        }
      });
    }
  </script>

</body>
</html>
    `;

    await fs.writeFile(path.join(reportDir, 'report.html'), htmlContent);
  }
}

module.exports = new Reporter();