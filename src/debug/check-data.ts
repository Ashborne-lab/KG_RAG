import { readFileSync } from 'fs';
import { join } from 'path';

const path = join(process.cwd(), 'data', 'graphs', 'hotpotqa-kg-new.json');
console.log(`📂 Loading Graph from: ${path}`);

const data = JSON.parse(readFileSync(path, 'utf-8'));
const nodes = data.nodes;
const edges = data.edges;

console.log(`📊 Total Nodes: ${nodes.length}`);
console.log(`🔗 Total Edges: ${edges.length}`);

// The specific things we failed to answer
const targets = [
    "Animorphs",       // Q3 Answer
    "Kansas Song",     // Q11 Answer
    "Rock Chalk",      // Q11 Answer part
    "Protocol",        // Q2 Answer (Chief of Protocol)
    "Aladin",          // Q7
    "Centennial",      // Q8 (Arena)
    "3,677",           // Q8 (Capacity)
    "Guns",            // Q13
    "1999"             // Q13 Answer
];

console.log("\n🔎 SEARCHING FOR MISSING FACTS:\n");

targets.forEach(target => {
    // 1. Check if Node exists
    const foundNodes = nodes.filter((n: any) => 
        n.props.name && n.props.name.toLowerCase().includes(target.toLowerCase())
    );

    if (foundNodes.length > 0) {
        console.log(`✅ FOUND NODE: "${target}"`);
        foundNodes.forEach((n: any) => {
            console.log(`   - ID: ${n.id} | Label: ${n.label} | Name: ${n.props.name}`);
            
            // 2. Check connections
            const connectedEdges = edges.filter((e: any) => e.from === n.id || e.to === n.id);
            console.log(`   - Connections: ${connectedEdges.length}`);
            connectedEdges.forEach((e: any) => {
                const otherId = e.from === n.id ? e.to : e.from;
                const otherNode = nodes.find((on: any) => on.id === otherId);
                console.log(`     -> [${e.label}] -> ${otherNode?.props.name}`);
            });
        });
    } else {
        console.log(`❌ MISSING NODE: "${target}" (Extraction Failed)`);
    }
    console.log("-".repeat(40));
});