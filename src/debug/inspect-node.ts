import 'dotenv/config';
import { join } from 'path';
import { readFileSync } from 'fs';

async function main() {
    console.log("🔍 INSPECTING NODE DATA...");
    const kgPath = join(process.cwd(), 'data', 'graphs', 'hotpotqa-kg.json');
    const rawData = readFileSync(kgPath, 'utf-8');
    const data = JSON.parse(rawData);

    // Target Entities for Q1
    const targets = ["Scott Derrickson", "Ed Wood"];

    for (const target of targets) {
        console.log(`\n--- Looking for: ${target} ---`);
        
        // 1. Find Node
        const node = data.nodes.find((n: any) => 
            n.props.name && n.props.name.toLowerCase().includes(target.toLowerCase())
        );

        if (!node) {
            console.log(`❌ Node NOT FOUND.`);
            continue;
        }

        console.log(`✅ Found Node: ${node.props.name} (ID: ${node.id})`);
        console.log(`   Props:`, node.props);

        // 2. Find Edges (Relationships)
        const edges = data.edges.filter((e: any) => e.from === node.id || e.to === node.id);
        
        if (edges.length === 0) {
            console.log(`❌ NO EDGES connected to this node.`);
        } else {
            console.log(`🔗 Found ${edges.length} connections:`);
            edges.forEach((e: any) => {
                const otherId = e.from === node.id ? e.to : e.from;
                const otherNode = data.nodes.find((n: any) => n.id === otherId);
                const otherName = otherNode ? otherNode.props.name : "Unknown";
                console.log(`   - [${e.label}] -> ${otherName}`);
            });
        }
    }
}

main();