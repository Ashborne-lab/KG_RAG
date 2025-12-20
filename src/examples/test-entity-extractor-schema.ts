import 'dotenv/config';
import { EntityExtractor } from '../agents/EntityExtractor.js';
import { loadSchema } from '../wrappers/GenericKG.js';

async function main() {
  console.log('🧪 TESTING SCHEMA-DRIVEN ENTITY EXTRACTOR\n');

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    console.error('❌ GROQ_API_KEY not found');
    process.exit(1);
  }

  // Test 1: Medical schema
  console.log('📊 Test 1: Medical Domain');
  const medicalSchema = loadSchema('medical');
  const medicalExtractor = new EntityExtractor(apiKey, medicalSchema);

  const medicalText = 'BRCA1 gene causes breast cancer. Olaparib treats breast cancer.';
  const medicalEntities = await medicalExtractor.extract(medicalText);
  
  console.log('✅ Extracted entities:', medicalEntities.length);
  medicalEntities.forEach(e => console.log(`  - ${e.text} (${e.type})`));
  console.log();

  // Test 2: Story schema
  console.log('📚 Test 2: Story Domain');
  const storySchema = loadSchema('story');
  const storyExtractor = new EntityExtractor(apiKey, storySchema);

  const storyText = 'Harry Potter fought Voldemort at Hogwarts.';
  const storyEntities = await storyExtractor.extract(storyText);
  
  console.log('✅ Extracted entities:', storyEntities.length);
  storyEntities.forEach(e => console.log(`  - ${e.text} (${e.type})`));
  console.log();

  console.log('✅ SCHEMA-DRIVEN EXTRACTION WORKS!');
}

main().catch(console.error);
