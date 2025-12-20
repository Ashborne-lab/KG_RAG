import 'dotenv/config';
import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'fs';
import { join, extname } from 'path';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';
import { KGPopulator } from '../agents/KGPopulator.js';

const program = new Command();

program
  .name('kg-ingest')
  .description('Ingest documents into the knowledge graph')
  .version('1.0.0')
  .option('-s, --schema <name>', 'Schema to use', 'medical');

program.command('text <content>')
  .description('Ingest text directly')
  .action(async (content: string) => {
    const options = program.opts();
    await ingestText(content, options.schema);
  });

program.command('file <path>')
  .description('Ingest from a file')
  .action(async (path: string) => {
    const options = program.opts();
    await ingestFile(path, options.schema);
  });

program.command('dir <path>')
  .description('Ingest all files from directory')
  .option('-r, --recursive', 'Process subdirectories')
  .action(async (path: string, cmdOptions: any) => {
    const options = program.opts();
    await ingestDirectory(path, options.schema, cmdOptions.recursive);
  });

program.command('stats')
  .description('Show graph statistics')
  .action(async () => {
    const options = program.opts();
    await showStats(options.schema);
  });

async function initializeKG(schemaName: string) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    console.error(chalk.red('Error: GROQ_API_KEY not found'));
    process.exit(1);
  }
  
  const schema = loadSchema(schemaName);
  const kg = createKG(schemaName);
  const populator = new KGPopulator(apiKey, kg, schema);

  return { kg, populator };
}

async function ingestText(content: string, schemaName: string) {
  console.log(chalk.blue.bold('\nDOCUMENT INGESTION\n'));
  
  const spinner = ora('Initializing...').start();

  let kg, populator;

  try {
    const initialized = await initializeKG(schemaName);
    kg = initialized.kg;
    populator = initialized.populator;

    spinner.text = 'Extracting entities and relationships';
    const stats = await populator.populateFromText(content);

    spinner.succeed(chalk.green('Ingestion complete'));
    displayStats(stats);

    const savePath = './data/kg-state.json';
    const graphData = kg.toJSON();
    writeFileSync(savePath, JSON.stringify(graphData, null, 2));
    console.log(chalk.green(`Graph saved to: ${savePath}\n`));

  } catch (error: any) {
    spinner.fail(chalk.red('Ingestion failed'));
    console.error(chalk.red(error.message));
    process.exit(1);
  }
}

async function ingestFile(filePath: string, schemaName: string) {
  console.log(chalk.blue.bold('\nDOCUMENT INGESTION\n'));
  console.log(chalk.gray('File:'), filePath, '\n');

  const spinner = ora('Reading file...').start();

  let kg, populator;

  try {
    const content = readFileSync(filePath, 'utf-8');

    const initialized = await initializeKG(schemaName);
    kg = initialized.kg;
    populator = initialized.populator;

    spinner.text = 'Extracting entities and relationships';
    const stats = await populator.populateFromText(content);

    spinner.succeed(chalk.green('Ingestion complete'));
    displayStats(stats);

    const savePath = './data/kg-state.json';
    const graphData = kg.toJSON();
    writeFileSync(savePath, JSON.stringify(graphData, null, 2));
    console.log(chalk.green(`Graph saved to: ${savePath}\n`));

  } catch (error: any) {
    spinner.fail(chalk.red('Ingestion failed'));
    console.error(chalk.red(error.message));
    process.exit(1);
  }
}

async function ingestDirectory(dirPath: string, schemaName: string, recursive: boolean = false) {
  console.log(chalk.blue.bold('\nBATCH DOCUMENT INGESTION\n'));

  const spinner = ora('Scanning directory...').start();

  let kg, populator;

  try {
    const files = findTextFiles(dirPath, recursive);
    if (files.length === 0) {
      spinner.warn(chalk.yellow('No text files found'));
      return;
    }

    const initialized = await initializeKG(schemaName);
    kg = initialized.kg;
    populator = initialized.populator;

    let totalStats = {
      totalEntities: 0,
      addedEntities: 0,
      totalRelationships: 0,
      addedRelationships: 0,
      processingTime: 0
    };

    let fileIndex = 0;
     for (const file of files) {
     fileIndex++;
     spinner.text = `Processing ${fileIndex} / ${files.length} : ${file}`;
    
    
     const content = readFileSync(file, 'utf-8');
      const stats = await populator.populateFromText(content);

      totalStats.totalEntities += stats.totalEntities;
      totalStats.addedEntities += stats.addedEntities;
      totalStats.totalRelationships += stats.totalRelationships;
      totalStats.addedRelationships += stats.addedRelationships;
      totalStats.processingTime += stats.processingTime;
    }

    spinner.succeed(chalk.green(`Processed ${files.length} files`));

    console.log(chalk.blue('\nAGGREGATE STATISTICS:\n'));
    console.log(chalk.gray('  Files:'), files.length);
    console.log(chalk.gray('  Entities added:'), totalStats.addedEntities);
    console.log(chalk.gray('  Relationships added:'), totalStats.addedRelationships);
    console.log(chalk.gray('  Total time:'), totalStats.processingTime.toFixed(2) + 's\n');

    const savePath = './data/kg-state.json';
    const graphData = kg.toJSON();
    writeFileSync(savePath, JSON.stringify(graphData, null, 2));
    console.log(chalk.green(`Graph saved to: ${savePath}\n`));

  } catch (error: any) {
    spinner.fail(chalk.red('Batch ingestion failed'));
    console.error(chalk.red(error.message));
    process.exit(1);
  }
}

function findTextFiles(dirPath: string, recursive: boolean): string[] {
  const files: string[] = [];
  const validExtensions = ['.txt', '.md', '.text'];

  function scan(dir: string) {
    const entries = readdirSync(dir);
    for (const entry of entries) {
      const fullPath = join(dir, entry);
      const stat = statSync(fullPath);

      if (stat.isDirectory() && recursive) {
        scan(fullPath);
      } else if (stat.isFile()) {
        const ext = extname(fullPath).toLowerCase();
        if (validExtensions.includes(ext)) {
          files.push(fullPath);
        }
      }
    }
  }
  
  scan(dirPath);
  return files;
}

function displayStats(stats: any) {
  console.log(chalk.blue('\nINGESTION STATISTICS:\n'));
  console.log(chalk.gray('  Entities added:'), stats.addedEntities);
  console.log(chalk.gray('  Relationships added:'), stats.addedRelationships);
  console.log(chalk.gray('  Processing time:'), stats.processingTime.toFixed(2) + 's\n');
}

async function showStats(schemaName: string) {
  console.log(chalk.blue.bold('\nKNOWLEDGE GRAPH STATISTICS\n'));
  
  const spinner = ora('Loading graph...').start();
  
  try {
    const { kg, populator } = await initializeKG(schemaName);
    
    const savePath = './data/kg-state.json';
    const data = JSON.parse(readFileSync(savePath, 'utf-8'));
    kg.fromJSON(data);
    
    const stats = populator.getKGStats();
    spinner.succeed(chalk.green('Graph loaded'));

    console.log(chalk.gray('\n  Total Nodes:'), stats.totalNodes);
    console.log(chalk.gray('  Total Edges:'), stats.totalEdges);
    console.log();

    console.log(chalk.blue('Nodes by Type:\n'));
    for (const [label, count] of Object.entries(stats.nodesByLabel)) {
      console.log(chalk.gray(`  ${label}:`), count);
    }
    console.log();
    
  } catch (error: any) {
    spinner.fail(chalk.red('Failed to load graph'));
    console.error(chalk.red(error.message));
    process.exit(1);
  }
}

program.parse(process.argv);
if (!process.argv.slice(2).length) {
  program.outputHelp();
}
