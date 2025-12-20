#!/usr/bin/env node

import 'dotenv/config';
import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import readline from 'readline/promises';
import { stdin as input, stdout as output } from 'process';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';
import { QueryAgent } from '../agents/QueryAgent.js';
import { readFileSync, existsSync } from 'fs';

const program = new Command();

program
  .name('kg-query')
  .description('Query Knowledge Graph with natural language')
  .version('1.0.0')
  .option('-q, --question <text>', 'Single question mode')
  .option('-s, --schema <name>', 'Schema to use', 'medical')
  .option('--load <path>', 'Load graph from file', './data/kg-state.json')
  .parse(process.argv);

const options = program.opts();

(async () => {
  if (options.question) {
    await singleQuery(options.question, options.schema, options.load);
  } else {
    await interactiveMode(options.schema, options.load);
  }
})();

async function initializeQueryAgent(schemaName: string, loadPath?: string): Promise<{ agent: QueryAgent; nodesCount: number; edgesCount: number }> {
  const apiKey = process.env.GROQ_API_KEY;
  
  if (!apiKey) {
    console.error(chalk.red('Error: GROQ_API_KEY not found in .env file'));
    process.exit(1);
  }

  const schema = loadSchema(schemaName);
  const kg = createKG(schemaName);
  let nodesCount = 0;
  let edgesCount = 0;
  
  if (loadPath && existsSync(loadPath)) {
    try {
      const data = JSON.parse(readFileSync(loadPath, 'utf-8'));
      kg.fromJSON(data);
      
      const snapshot = kg.toJSON();
      nodesCount = snapshot.nodes.length;
      edgesCount = snapshot.edges.length;
      
      console.log(chalk.green(`Loaded graph from: ${loadPath}`));
      console.log(chalk.gray(`Nodes: ${nodesCount}, Edges: ${edgesCount}\n`));
    } catch (error: any) {
      console.warn(chalk.yellow(`Could not load graph: ${error.message}`));
      console.log(chalk.gray('Starting with empty graph\n'));
    }
  }

  const agent = new QueryAgent(apiKey, kg, schema);
  return { agent, nodesCount, edgesCount };
}

async function singleQuery(question: string, schemaName: string, loadPath?: string) {
  console.log(chalk.blue.bold('\nKG-RAG QUERY\n'));
  console.log(chalk.gray('Question:'), question, '\n');

  const spinner = ora('Initializing...').start();
  
  try {
    spinner.text = 'Loading Knowledge Graph...';
    const { agent, nodesCount } = await initializeQueryAgent(schemaName, loadPath);
    
    if (nodesCount === 0) {
      spinner.fail(chalk.red('No data in knowledge graph'));
      process.exit(1);
    }
    
    spinner.text = 'Processing query...';
    const result = await agent.query(question);
    
    spinner.stop();
    displayResult(result);
    
  } catch (error: any) {
    spinner.fail(chalk.red('Query failed'));
    console.error(chalk.red(error.message));
    process.exit(1);
  }
}

async function interactiveMode(schemaName: string, loadPath?: string) {
  console.log(chalk.blue.bold('\nKG-RAG INTERACTIVE QUERY INTERFACE\n'));
  
  const spinner = ora('Initializing...').start();
  
  let agent: QueryAgent;
  let nodesCount: number;
  
  try {
    const initialized = await initializeQueryAgent(schemaName, loadPath);
    agent = initialized.agent;
    nodesCount = initialized.nodesCount;
    
    if (nodesCount === 0) {
      spinner.fail(chalk.red('No data in knowledge graph'));
      process.exit(1);
    }
    
    spinner.succeed(chalk.green('Ready for queries'));
    console.log();
    
  } catch (error: any) {
    spinner.fail(chalk.red('Initialization failed'));
    console.error(chalk.red(error.message));
    process.exit(1);
  }

  const rl = readline.createInterface({ input, output });
  let queryCount = 0;
  
  console.log(chalk.gray('Type "exit" to quit\n'));
  
  while (true) {
    try {
      const question = await rl.question(chalk.cyan('Question: '));
      
      if (!question || question.toLowerCase() === 'exit') {
        console.log(chalk.yellow('\nGoodbye\n'));
        rl.close();
        process.exit(0);
      }
      
      queryCount++;
      console.log();
      
      const spinner = ora('Processing...').start();
      
      try {
        const result = await agent.query(question);
        spinner.stop();
        displayResult(result, queryCount);
      } catch (error: any) {
        spinner.fail(chalk.red('Query failed'));
        console.error(chalk.red(error.message));
      }
      
    } catch (error: any) {
      console.error(chalk.red('\nError:'), error.message);
      break;
    }
  }
  
  rl.close();
}

function displayResult(result: any, queryNum?: number) {
  console.log(chalk.blue('\nANSWER:\n'));
  console.log(chalk.green(`   ${result.answer}`));
  
  console.log(chalk.blue('\nMETADATA:\n'));
  
  const entities = result.entities || [];
  const nodes = result.subGraph?.nodes || [];
  const edges = result.subGraph?.edges || [];
  const confidence = result.confidence || 0;
  const time = result.processingTime || 0;
  
  console.log(chalk.gray('   Entities:'), entities.join(', ') || 'None');
  console.log(chalk.gray('   Context:'), `${nodes.length} nodes, ${edges.length} edges`);
  console.log(chalk.gray('   Confidence:'), `${(confidence * 100).toFixed(1)}%`);
  console.log(chalk.gray('   Time:'), `${time.toFixed(2)}s`);
  console.log();
}
