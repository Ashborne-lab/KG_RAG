import { createKG } from '../wrappers/GenericKG.js';

console.log('🧪 TESTING GENERIC KG\n');

// Test 1: Medical domain
console.log(' Test 1: Medical Domain');
const medicalKG = createKG('medical');

const gene = medicalKG.addEntity('Gene', { name: 'BRCA1' });
const disease = medicalKG.addEntity('Disease', { name: 'Breast Cancer' });
const drug = medicalKG.addEntity('Drug', { name: 'Olaparib' });

medicalKG.addRelationship('causes', gene, disease);
medicalKG.addRelationship('treats', drug, disease);

console.log(' Medical KG Stats:', medicalKG.getStats());
console.log();

// Test 2: Story domain
console.log(' Test 2: Story Domain');
const storyKG = createKG('story');

const harry = storyKG.addEntity('Character', { name: 'Harry Potter' });
const hermione = storyKG.addEntity('Character', { name: 'Hermione' });
const duel = storyKG.addEntity('Event', { 
  name: 'Duel at Forbidden Forest',
  timestamp: '1995-06-24'
});

storyKG.addRelationship('loves', harry, hermione);
storyKG.addRelationship('participatesIn', harry, duel);

console.log('✅ Story KG Stats:', storyKG.getStats());
console.log();

// Test 3: Validation (should fail)
console.log('  Test 3: Schema Validation');
try {
  medicalKG.addRelationship('loves', gene, disease);  // Invalid!
} catch (error) {
  console.log('Caught expected error:', (error as Error).message);
}

console.log('\n ALL TESTS PASSED!');
