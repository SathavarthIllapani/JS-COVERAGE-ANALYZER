const fs = require('fs-extra');
const path = require('path');
const { program } = require('commander');
const chalk = require('chalk');
const ora = require('ora');
const instrumenter = require('./instrumenter');
const runner = require('./runner');
const analyzer = require('./analyzer');
const reporter = require('./reporter');
const mutationEngine = require('./mutationEngine');

program
  .version('1.0.0')
  .description('JavaScript Coverage Analyzer')
  .argument('<file>', 'JavaScript file to analyze')
  .action(async (file) => {
    const spinner = ora('Starting analysis...').start();
    try {
      const inputPath = path.resolve(path.normalize(file));
      if (!await fs.pathExists(inputPath)) {
        spinner.fail(chalk.red(`File not found: ${inputPath}`));
        process.exit(1);
      }

      const originalCode = await fs.readFile(inputPath, 'utf8');

      // 1. Instrumentation (Babel)
      spinner.text = 'Parsing and instrumenting code with Babel...';
      const { instrumentedCode, astInfo, assertionsMap } = instrumenter.instrument(originalCode);

      // 2. Execution (Natively via Node)
      spinner.text = 'Executing instrumented code...';
      spinner.stop();
      
      const executionResult = await runner.run(instrumentedCode, inputPath, { silent: true });

      // 3. Analysis (Compute Metrics & MC/DC)
      spinner.start('Analyzing execution traces...');
      const analysisData = analyzer.analyze(astInfo, executionResult, assertionsMap);
      
      // Run mutation testing
      spinner.stop(); 
      try {
        const mutationResult = await mutationEngine.computeMutationScore(originalCode, inputPath, astInfo);
        analysisData.mutationScore = mutationResult.score;
      } catch (mutationErr) {
        analysisData.mutationScore = 0.00;
      }

      // 4. Reporting
      spinner.start('Generating reports...');
      const baseName = path.basename(inputPath, '.js');
      const reportDir = path.join(require('os').homedir(), 'Downloads', `js_coverage_report_${baseName}`);
      await fs.emptyDir(reportDir);
      
      // Pass inputPath (4th parameter) for source code view in HTML report
      await reporter.generate(reportDir, analysisData, path.basename(inputPath), inputPath);
      spinner.succeed(chalk.green('Analysis Complete!'));

      // Clean CLI Output Summary
      console.log('\n=========================================');
      console.log(chalk.bold(' JavaScript Coverage Analysis Completed'));
      console.log('=========================================');
      console.log(`Input File           : ${path.basename(inputPath)}`);
      console.log(`Statement Coverage   : ${analysisData.statementCoverage}%`);
      console.log(`Branch Coverage      : ${analysisData.branchCoverage}%`);
      console.log(`Condition Coverage   : ${analysisData.conditionCoverage}%`);
      console.log(`Decision Coverage    : ${analysisData.decisionCoverage}%`);
      console.log(`MC/DC Coverage       : ${analysisData.mcdcCoverage}%`);
      console.log(`Mutation Score       : ${analysisData.mutationScore}%`);
      console.log(`Assertions Created   : ${analysisData.assertionsCreated}`);
      console.log(`Assertions Passed    : ${analysisData.assertionsPassed}`);
      console.log(`Assertions Failed    : ${analysisData.assertionsFailed}`);
      console.log(`Runtime Exceptions   : ${analysisData.runtimeExceptions}`);
      console.log(`Failures Detected    : ${analysisData.failuresDetected}`);
      console.log(`Execution Time       : ${analysisData.executionTimeSec} sec`);
      console.log('Reports Saved To:');
      console.log(chalk.cyan(reportDir + '/'));
      console.log('=========================================\n');

    } catch (err) {
      if (spinner.isSpinning) {
        spinner.fail(chalk.red('Analysis failed.'));
      }
      console.error(err);
      process.exit(1);
    }
  });

program.parse(process.argv);