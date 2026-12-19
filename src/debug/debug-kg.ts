import 'dotenv/config';
import { join } from 'path';
import { readFileSync } from 'fs';
import { GenericKG } from '../wrappers/GenericKG.js';

async function main() {
    console.log("🔍 DIAGNOSING KNOWLEDGE GRAPH...");
    const kgPath = join(process.cwd(), 'data', 'graphs', 'hotpotqa-kg.json');
    
    // 1. Check if file exists and load it
    try {
        const rawData = readFileSync(kgPath, 'utf-8');
        const data = JSON.parse(rawData);
        console.log(`✅ File loaded. Size: ${(rawData.length / 1024 / 1024).toFixed(2)} MB`);
        console.log(`📊 Stats: ${data.nodes?.length || 0} nodes, ${data.edges?.length || 0} edges`);

        if (!data.nodes || data.nodes.length === 0) {
            console.error("❌ CRITICAL: The 'nodes' array is empty or missing!");
            return;
        }

        // 2. Check Node Format (Print first 3 nodes)
        console.log("\n--- Sample Nodes (First 3) ---");
        console.log(data.nodes.slice(0, 3));

        // 3. Test Specific Lookups (From your failed logs)
        // These are the entities the Agent couldn't find in your logs
        const testEntities = [
            "Scott Derrickson", // Q1
            "Ed Wood",          // Q1
            "2014 S/S",         // Q6
            "Winner",           // Q6 (The answer)
            "South Korea",      // Q6
            "Aladin",           // Q7
            "Lewiston Maineiacs"// Q8
        ];

        console.log("\n--- Testing Entity Lookup ---");
        const kg = new GenericKG(data);
        const snapshot = kg.toJSON();

        for (const term of testEntities) {
            const found = snapshot.nodes.find((n: any) => 
                (n.props.name && n.props.name.toLowerCase().includes(term.toLowerCase())) ||
                (n.id.toLowerCase().includes(term.toLowerCase()))
            );

            if (found) {
                console.log(`✅ FOUND: "${term}" -> ID: ${found.id} (Label: ${found.label})`);
            } else {
                console.log(`❌ MISSING: "${term}"`);
            }
        }

    } catch (e: any) {
        console.error(`❌ ERROR reading graph: ${e.message}`);
    }
}

main();