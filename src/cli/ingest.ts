import 'dotenv/config';
import { Command   } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import {readFileSync ,readdirSync,statSync,writeFileSync,existsSync} from 'fs';
import {join,extname} from 'path';
import { MedicalKG } from '../wrappers/medical/MedicalKG.js';
import { KGPopulator } from '../agents/KGPopulator.js';

const program = new Command();

program.name('kg-ingest').description('Ingest documents into the knowledge graph').version('1.0.0');

program.command('text <content>')
    .description('Ingest text directly')
    .action(async(content: string) =>{
        if (!content) {
            console.error(chalk.red('Error: Content cannot be empty'));
            process.exit(1);
        }
        await ingestText(content);
    });

program.command('file <path>')
        .description('Ingest from a file (txt,md)')
        .action(async(path: string)=>{
            if (!path) {
                console.error(chalk.red('Error: File path cannot be empty'));
                process.exit(1);
            }
            await ingestFile(path);
        });

program
  .command('dir <path>')
  .description('Ingest all files from a directory')
  .option('-r, --recursive', 'Process subdirectories recursively')
  .action(async (path: string, options: any) => {
    await ingestDirectory(path, options.recursive);
  });
// Command: Show graph stats
program
  .command('stats')
  .description('Show current graph statistics')
  .action(async () => {
    await showStats();
  });

  async function initializeKG() {
    const apiKey=process.env.GROQ_API_KEY;
    if(!apiKey){
        console.error(chalk.red('Error:GROQ_API_KEY not found in the .env file'));
        process.exit(1);

    }
    const kg=new MedicalKG();
    const populator=new KGPopulator(apiKey,kg);

    return {kg, populator};

  }

 async function ingestText(content: string) {
  console.log(chalk.blue.bold('\n DOCUMENT INGESTION \n'));
  console.log(chalk.gray('Text Length: '), content.length, 'characters\n');

  const spinner = ora('Initializing..').start();

  // Declare these OUTSIDE the try block
  let kg: MedicalKG;
  let populator: KGPopulator;

  try {
    const initialized = await initializeKG();
    kg = initialized.kg;
    populator = initialized.populator;

    spinner.text = 'Extracting entities and relationships.';
    const stats = await populator.populateFromText(content);

    spinner.succeed(chalk.green('Ingestion complete!'));

    displayStats(stats);

    // Now kg and populator are accessible here!
    const savePath = './data/kg-state.json';
    const snapshot = populator.getKGStats();

    try {
      const graphData = kg.getEngine().toJSON();
      writeFileSync(savePath, JSON.stringify(graphData, null, 2));
      console.log(chalk.green(`💾 Graph saved to: ${savePath}`));
      console.log(chalk.gray(`   Nodes: ${snapshot.totalNodes}, Edges: ${snapshot.totalEdges}\n`));
    } catch (error: any) {
      console.warn(chalk.yellow(`⚠️  Warning: Could not save graph: ${error.message}`));
    }

  } catch (error: any) {
    spinner.fail(chalk.red('Ingestion Failed'));
    console.error(chalk.red(error.message));
    process.exit(1);
  }
}


async function ingestFile(filePath: string) {
  if (!filePath) {
    console.error(chalk.red('Error: File path cannot be empty'));
    process.exit(1);
  }
  console.log(chalk.blue.bold('\n📚 DOCUMENT INGESTION\n'));
  console.log(chalk.gray('File:'), filePath, '\n');

  const spinner = ora('Reading file...').start();

  // Declare OUTSIDE try block
  let kg: MedicalKG;
  let populator: KGPopulator;

  try {
    const content = readFileSync(filePath, 'utf-8');
    spinner.text = `Loaded ${content.length} characters`;

    spinner.text = 'Initializing KG';
    const initialized = await initializeKG();
    kg = initialized.kg;
    populator = initialized.populator;

    spinner.text = 'Extracting entities and relationships';
    const stats = await populator.populateFromText(content);

    spinner.succeed(chalk.green('Ingestion complete'));
    displayStats(stats);

    // Save graph
    const savePath = './data/kg-state.json';
    const snapshot = populator.getKGStats();

    try {
      const graphData = kg.getEngine().toJSON();
      writeFileSync(savePath, JSON.stringify(graphData, null, 2));
      console.log(chalk.green(`💾 Graph saved to: ${savePath}`));
      console.log(chalk.gray(`   Nodes: ${snapshot.totalNodes}, Edges: ${snapshot.totalEdges}\n`));
    } catch (error: any) {
      console.warn(chalk.yellow(`⚠️  Warning: Could not save graph: ${error.message}`));
    }

  } catch (error: any) {
    spinner.fail(chalk.red('Ingestion failed'));
    if (error.code === 'ENOENT') {
      console.error(chalk.red(`File not found : ${filePath}`));
    } else {
      console.error(chalk.red(error.message));
    }
    process.exit(1);
  }
}

    
async function ingestDirectory(dirPath: string, recursive: boolean = false) {
  if (!dirPath) {
    console.error(chalk.red('Error: Directory path cannot be empty'));
    process.exit(1);
  }
  console.log(chalk.blue.bold('\n📚 BATCH DOCUMENT INGESTION\n'));
  console.log(chalk.gray('Directory:'), dirPath);
  console.log(chalk.gray('Recursive:'), recursive ? 'Yes' : 'No', '\n');

  const spinner = ora('Scanning directory...').start();

  // Declare OUTSIDE try block
  let kg: MedicalKG;
  let populator: KGPopulator;

  try {
    const files = findTextFiles(dirPath, recursive);
    if (files.length === 0) {
      spinner.warn(chalk.yellow('No text files found'));
      return;
    }
    spinner.text = `Found ${files.length} files`;
    spinner.text = 'Initializing KG';
    
    const initialized = await initializeKG();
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

    spinner.succeed(chalk.green(`Processed ${files.length} files!`));

    console.log(chalk.blue('\n AGGREGATE STATISTICS:\n'));
    console.log(chalk.gray('  Files processed:'), files.length);
    console.log(chalk.gray('  Total entities:'), totalStats.totalEntities);
    console.log(chalk.gray('  Entities added:'), totalStats.addedEntities);
    console.log(chalk.gray('  Total relationships:'), totalStats.totalRelationships);
    console.log(chalk.gray('  Relationships added:'), totalStats.addedRelationships);
    console.log(chalk.gray('  Total time:'), totalStats.processingTime.toFixed(2) + 's');
    console.log(chalk.gray('  Avg per file:'), (totalStats.processingTime / files.length).toFixed(2) + 's');
    console.log();

    // Save graph
    const savePath = './data/kg-state.json';
    const snapshot = populator.getKGStats();

    try {
      const graphData = kg.getEngine().toJSON();
      writeFileSync(savePath, JSON.stringify(graphData, null, 2));
      console.log(chalk.green(`💾 Graph saved to: ${savePath}`));
      console.log(chalk.gray(`   Nodes: ${snapshot.totalNodes}, Edges: ${snapshot.totalEdges}\n`));
    } catch (error: any) {
      console.warn(chalk.yellow(`⚠️  Warning: Could not save graph: ${error.message}`));
    }

  } catch (error: any) {
    spinner.fail(chalk.red(' Batch ingestion failed'));
    console.error(chalk.red(error.message));
    process.exit(1);
  }
}

    
      function findTextFiles(dirPath:string,recursive:boolean):string[] {
        const files:string[]=[];
        const validExtensions=['.txt','.md','.text'];

        function scan (dir:string){
            const entries =readdirSync(dir);
            for(const entry of entries){
                const fullPath=join(dir,entry);
                const stat=statSync(fullPath);

                if(stat.isDirectory()&& recursive){
                    scan(fullPath);
                }else if(stat.isFile()){
                    const ext= extname(fullPath).toLowerCase();
                    if(validExtensions.includes(ext)){
                        files.push(fullPath);
                    }
                }
            }
        }
        scan(dirPath);
        return files;
      }
    
      function displayStats(stats:any){
        console.log(chalk.blue('\n INGESTION STATISTICS:\n'));
        console.log(chalk.gray('  Entities extracted:'), stats.totalEntities);
        console.log(chalk.gray('  Entities added:'), stats.addedEntities);
        console.log(chalk.gray('  Entities skipped:'), stats.skippedEntities);
        console.log();
        console.log(chalk.gray('  Relationships extracted:'), stats.totalRelationships);
        console.log(chalk.gray('  Relationships added:'), stats.addedRelationships);
        console.log(chalk.gray('  Relationships skipped:'), stats.skippedRelationships);
        console.log();
        console.log(chalk.gray('  Processing time:'), stats.processingTime.toFixed(2) + 's');
        console.log();

        if(Object.keys(stats.byType).length>0){
            console.log(chalk.blue('Entities by type:\n'));
            for (const [type, count] of Object.entries(stats.byType)) {
             console.log(chalk.gray(`  ${type}:`), count);
             }
            console.log();
        }
        if (Object.keys(stats.byRelationType).length > 0) {
         console.log(chalk.blue('Relationships by Type:\n'));
         for (const [type, count] of Object.entries(stats.byRelationType)) {
           console.log(chalk.gray(`  ${type}:`), count);
         }
         console.log();
         }
      }
    
 async function showStats() {
  console.log(chalk.blue.bold('\n📊 KNOWLEDGE GRAPH STATISTICS\n'));
  const spinner = ora('Loading graph...').start();
  
  try {
    const { kg, populator } = await initializeKG();
    
    // Try to load saved graph
    const savePath = './data/kg-state.json';
    try {
      const data = JSON.parse(readFileSync(savePath, 'utf-8'));
      kg.getEngine().fromJSON(data);
      spinner.text = 'Graph loaded from disk';
    } catch (error: any) {
      spinner.warn(chalk.yellow('⚠️  No saved graph found. Run "npm run ingest file <path>" first.'));
      return;
    }
    
    const stats = populator.getKGStats();
    spinner.succeed(chalk.green('✅ Graph loaded'));

    console.log(chalk.gray('\n  Total Nodes:'), stats.totalNodes);
    console.log(chalk.gray('  Total Edges:'), stats.totalEdges);
    console.log();

    console.log(chalk.blue('📦 Nodes by Type:\n'));

    for (const [label, count] of Object.entries(stats.nodesByLabel)) {
      console.log(chalk.gray(`  ${label}:`), count);
    }
    console.log();
    
    if (stats.totalEdges > 0) {
      console.log(chalk.blue('🔗 Edges by Type:\n'));
      for (const [label, count] of Object.entries(stats.edgesByLabel)) {
        console.log(chalk.gray(`  ${label}:`), count);
      }
      console.log();
    }
    
  } catch (error: any) {
    spinner.fail(chalk.red('❌ Failed to load graph'));
    console.error(chalk.red(error.message));
    process.exit(1);
  }
}

    
      program.parse(process.argv);
    if(!process.argv.slice(2).length){
        program.outputHelp();
    }

