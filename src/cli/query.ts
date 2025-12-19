#!/usr/bin/env node

import 'dotenv/config';
import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import readline from 'readline/promises';
import { stdin as input, stdout as output } from 'process';
import { MedicalKG } from '../wrappers/medical/MedicalKG.js';
import { QueryAgent } from '../agents/QueryAgent.js';
import { readFileSync, existsSync } from 'fs';

const program = new Command();

program
  .name('kg-query')
  .description('🤖 Query Knowledge Graph with natural language')
  .version('1.0.0')
  .option('-q, --question <text>', 'Single question mode')
  .option('--load <path>', 'Load graph from file', './data/kg-state.json')
  .parse(process.argv);

const options = program.opts();

(async () => {
  if (options.question) {
    await singleQuery(options.question, options.load);
  } else {
    await interactiveMode(options.load);
  }
})();

async function initializeQueryAgent(loadPath?: string): Promise<{ agent: QueryAgent; nodesCount: number; edgesCount: number }> {
  const apiKey = process.env.GROQ_API_KEY;
  
  if (!apiKey) {
    console.error(chalk.red('❌ Error: GROQ_API_KEY not found in .env file'));
    console.log(chalk.yellow('\n💡 Get free API key at: https://console.groq.com'));
    process.exit(1);
  }

  const kg = new MedicalKG();
  let nodesCount = 0;
  let edgesCount = 0;
  
  if (loadPath && existsSync(loadPath)) {
    try {
      const data = JSON.parse(readFileSync(loadPath, 'utf-8'));
      kg.getEngine().fromJSON(data);
      
      const snapshot = kg.getEngine().toJSON();
      nodesCount = snapshot.nodes.length;
      edgesCount = snapshot.edges.length;
      
      console.log(chalk.green(`📂 Loaded graph from: ${loadPath}`));
      console.log(chalk.gray(`   Nodes: ${nodesCount}, Edges: ${edgesCount}\n`));
    } catch (error: any) {
      console.warn(chalk.yellow(`⚠️  Could not load graph: ${error.message}`));
      console.log(chalk.gray('Starting with empty graph\n'));
    }
  } else {
    console.log(chalk.yellow('⚠️  No saved graph found.'));
    console.log(chalk.gray(`Run 'npm run ingest file <path>' first to populate the graph.\n`));
  }

  const agent = new QueryAgent(apiKey, kg);
  return { agent, nodesCount, edgesCount };
}

async function singleQuery(question: string, loadPath?: string) {
  console.log(chalk.blue.bold('\n🤖 KG-RAG QUERY\n'));
  console.log(chalk.gray('Question:'), question, '\n');

  const spinner = ora('Initializing...').start();
  
  try {
    spinner.text = 'Loading Knowledge Graph...';
    const { agent, nodesCount, edgesCount } = await initializeQueryAgent(loadPath);
    
    if (nodesCount === 0) {
      spinner.fail(chalk.red('❌ No data in knowledge graph!'));
      console.log(chalk.yellow('\n💡 Run "npm run ingest file <path>" first to add data.\n'));
      process.exit(1);
    }
    
    spinner.text = 'Processing query...';
    const result = await agent.query(question);
    
    spinner.stop();
    displayResult(result);
    
  } catch (error: any) {
    spinner.fail(chalk.red('❌ Query failed'));
    console.error(chalk.red(error.message));
    process.exit(1);
  }
}

async function interactiveMode(loadPath?: string) {
  console.log(chalk.blue.bold('\n🤖 KG-RAG INTERACTIVE QUERY INTERFACE\n'));
  console.log(chalk.gray('═'.repeat(60)));
  console.log();

  const spinner = ora('Initializing...').start();
  
  let agent: QueryAgent;
  let nodesCount: number;
  let edgesCount: number;
  
  try {
    const initialized = await initializeQueryAgent(loadPath);
    agent = initialized.agent;
    nodesCount = initialized.nodesCount;
    edgesCount = initialized.edgesCount;
    
    if (nodesCount === 0) {
      spinner.fail(chalk.red('❌ No data in knowledge graph!'));
      console.log(chalk.yellow('\n💡 Run "npm run ingest file <path>" first to add data.'));
      console.log(chalk.gray('Example: npm run ingest file data/sample/medical-sample.txt\n'));
      process.exit(1);
    }
    
    spinner.succeed(chalk.green('✅ Ready for queries!'));
    console.log();
    
  } catch (error: any) {
    spinner.fail(chalk.red('❌ Initialization failed'));
    console.error(chalk.red(error.message));
    process.exit(1);
  }

  const rl = readline.createInterface({ input, output });
  let queryCount = 0;
  
  console.log(chalk.blue('💡 Example queries:\n'));
  console.log(chalk.gray('   • What treats breast cancer?'));
  console.log(chalk.gray('   • What causes ovarian cancer?'));
  console.log(chalk.gray('   • What are the side effects of Olaparib?'));
  console.log(chalk.gray('   • Type "exit" to quit\n'));
  
  while (true) {
    try {
      const question = await rl.question(chalk.cyan('? Your question: '));
      
      if (!question || question.toLowerCase() === 'exit' || question.toLowerCase() === 'quit') {
        console.log(chalk.yellow('\n👋 Thanks for using KG-RAG! Goodbye!\n'));
        rl.close();
        process.exit(0);
      }
      
      queryCount++;
      console.log();
      
      const spinner = ora('Processing query...').start();
      
      try {
        const result = await agent.query(question);
        spinner.stop();
        
        displayResult(result, queryCount);
        
      } catch (error: any) {
        spinner.fail(chalk.red('❌ Query failed'));
        console.error(chalk.red(error.message));
      }
      
    } catch (error: any) {
      console.error(chalk.red('\n❌ Error:'), error.message);
      break;
    }
  }
  
  rl.close();
}

function displayResult(result: any, queryNum?: number) {
  if (queryNum) {
    console.log(chalk.blue.bold(`\n${'═'.repeat(60)}`));
    console.log(chalk.blue.bold(`QUERY #${queryNum}`));
    console.log(chalk.blue.bold('═'.repeat(60)));
  }
  
  console.log(chalk.blue('\n QUESTION:\n'));
  console.log(chalk.white(`   ${result.query}`));
  
  console.log(chalk.blue('\n ANSWER:\n'));
  
  const words = result.answer.split(' ');
  let line = '   ';
  for (const word of words) {
    if (line.length + word.length > 70) {
      console.log(chalk.green(line));
      line = '   ' + word + ' ';
    } else {
      line += word + ' ';
    }
  }
  if (line.trim().length > 0) {
    console.log(chalk.green(line));
  }
  
  console.log(chalk.blue('\n METADATA:\n'));
  
  // Safe access with proper defaults
  const entities = result.entities || [];
  const subgraph = result.subGraph || {};
  const nodes = subgraph.nodes || [];
  const edges = subgraph.edges || [];
  const confidence = result.confidence || 0;
  const processingTime = result.processingTime || 0;
  
  console.log(chalk.gray('   Entities found:'), entities.join(', ') || 'None');
  console.log(chalk.gray('   Graph context:'), `${nodes.length} nodes, ${edges.length} edges`);
  console.log(chalk.gray('   Confidence:'), `${(confidence * 100).toFixed(1)}%`);
  console.log(chalk.gray('   Response time:'), `${processingTime.toFixed(2)}s`);
  console.log();
}


