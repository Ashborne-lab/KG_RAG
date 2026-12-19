import { readFileSync } from 'fs';
import { join } from 'path';

const kgPath = join(process.cwd(), 'data', 'graphs', 'hotpotqa-kg.json');
const data = JSON.parse(readFileSync(kgPath, 'utf-8'));

const keywords = ['wood', 'scott', 'derrickson', 'stone', 'gap', 'mosque'];
const names = data.nodes.map((n: any) => n.props.name).filter((n: any) => n);

for (const keyword of keywords) {
  const matches = names.filter((n: string) => n.toLowerCase().includes(keyword));
  console.log(`\n"${keyword}": ${matches.length} matches`);
  matches.slice(0, 5).forEach((m: string) => console.log(`  - ${m}`));
}

console.log(`\nTotal unique entity names: ${new Set(names).size}`);
console.log(`Sample names (first 20):`);
names.slice(0, 20).forEach((n: string) => console.log(`  - ${n}`));
