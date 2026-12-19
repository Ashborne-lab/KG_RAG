import { readFileSync } from 'fs';
import { join } from 'path';

const path = join(process.cwd(), 'data', 'graphs', 'hotpotqa-kg-new.json');
const data = JSON.parse(readFileSync(path, 'utf-8'));

console.log("Searching for 'Scott Derrickson'...");

const scott = data.nodes.find((n: any) => n.props.name.includes("Scott Derrickson"));

if (!scott) {
    console.log("❌ Scott Derrickson NOT FOUND in nodes.");
} else {
    console.log("✅ Found Node:", scott);
    console.log("Searching for edges connected to Scott...");
    
    const edges = data.edges.filter((e: any) => e.from === scott.id || e.to === scott.id);
    
    if (edges.length === 0) {
        console.log("❌ Scott is an ISLAND (No edges connected).");
    } else {
        edges.forEach((e: any) => {
            const targetId = e.from === scott.id ? e.to : e.from;
            const target = data.nodes.find((n: any) => n.id === targetId);
            console.log(`- Connected via [${e.label}] to: ${target?.props.name} (${target?.label})`);
        });
    }
}