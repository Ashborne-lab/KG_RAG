import { readFileSync } from 'fs';
import { join } from 'path';
import { GenericKG } from '../wrappers/GenericKG.js';
import type { Schema } from '../Schema.js';

const kgPath = join(process.cwd(), 'data', 'hotpotqa-kg.json');
const kgData = JSON.parse(readFileSync(kgPath, 'utf-8'));

console.log(`Raw file has ${kgData.nodes?.length || 0} nodes, ${kgData.edges?.length || 0} edges`);

// Create KG properly
const dummySchema: Schema = { 
  domain: "general",
  version: "1.0",
  description: "Test",
  entityTypes: [], 
  relationTypes: [] 
};

const kg = new GenericKG(dummySchema);

// Load the graph data
if (kgData.nodes && kgData.nodes.length > 0) {
  for (const node of kgData.nodes) {
    kg.getEngine().addNode(node.id, node.label, node.props);
  }
}

if (kgData.edges && kgData.edges.length > 0) {
  for (const edge of kgData.edges) {
    kg.getEngine().addEdge(edge.source, edge.target, edge.type, edge.props);
  }
}

const snapshot = kg.toJSON();
console.log(`After loading: ${snapshot.nodes.length} nodes, ${snapshot.edges.length} edges`);

// Check for scott, wood
const scottNodes = snapshot.nodes.filter(n => n.props.name && n.props.name.toLowerCase().includes('scott'));
const woodNodes = snapshot.nodes.filter(n => n.props.name && n.props.name.toLowerCase().includes('wood'));

console.log(`\nFound ${scottNodes.length} nodes with 'scott':`);
scottNodes.slice(0, 5).forEach(n => console.log(`  - ${n.props.name}`));

console.log(`\nFound ${woodNodes.length} nodes with 'wood':`);
woodNodes.slice(0, 5).forEach(n => console.log(`  - ${n.props.name}`));
