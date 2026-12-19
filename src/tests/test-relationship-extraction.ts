import 'dotenv/config';
import { RelationshipExtractor } from '../agents/RelationshipExtractor.js';
import medicalSchema from '../schemas/medical-schema.json' with { type: 'json' };

async function testRelationshipExtraction(){
    console.log('Testing Relationship extracting agent\n :');

    const apiKey =process.env.GROQ_API_KEY;
    if(!apiKey){
        console.error('GROQ_API_KEY not found');
        return;
    }
    const extractor = new RelationshipExtractor(apiKey, medicalSchema as any);
    console.log('Test 1:Medical Relationship Extraction: ');
    const medicalText = `
    The BRCA1 gene encodes a tumor suppressor protein involved in DNA repair.
    Mutations in BRCA1 cause increased risk of breast cancer and ovarian cancer.
    Patients with BRCA1 mutations are often treated with PARP inhibitors like Olaparib.
    Olaparib inhibits the PARP enzyme and is FDA approved for treating breast cancer.
    Common side effects of Olaparib include fatigue and nausea.
  `;

    try {
        const startTime = Date.now();
        const relationships = await extractor.extract(medicalText);
        const duration=((Date.now()-startTime)/1000).toFixed(2);

        console.log(`Extracted ${relationships.length} relationshhips in ${duration.length}`);

        relationships.forEach((rel,idx)=>{
            console.log(`${idx+1}. ${rel.source} (${rel.sourceType})`);
            console.log(`----[${rel.relationship}]`);
            console.log(`   ${rel.target}  (${rel.targetType})`);
            console.log(` Confidence :${(rel.confidence!*100).toFixed(1)}%`);

            if(Object.keys(rel.properties || {}).length > 0){
                console.log(`   Properties: ${JSON.stringify(rel.properties)}`);
            }
            console.log();
        });
    }catch(error:any){
        console.error('Error :',error);
    }

    console.log('\n TEST 2: Multiple Entity Relationships\n');

  const complexText = `
    TP53 gene mutations are associated with various cancers including lung cancer.
    The TP53 protein regulates cell cycle and interacts with MDM2 protein.
    Aspirin treats inflammation by inhibiting COX-2 enzyme.
    Metformin is used to treat Type 2 Diabetes and prevents cardiovascular disease.
  `;

    try{
         const startTime = Date.now();
        const relationships = await extractor.extract(complexText);
        const duration = ((Date.now() - startTime) / 1000).toFixed(2);

        console.log(`✅ Extracted ${relationships.length} relationships in ${duration}s:\n`);

        const byType:Record<string,number> ={}
        relationships.forEach(rel=>{
            byType[rel.relationship] = (byType[rel.relationship] || 0)+1;
        });

        console.log('Relationships by Type:');
        for (const [type, count] of Object.entries(byType)) {
        console.log(`   ${type}: ${count}`);
    }
         console.log();

         console.log('Sample Relationships:');
         relationships.slice(0, 5).forEach(rel => {
         console.log(`   ${rel.source} --[${rel.relationship}]--> ${rel.target}`);
         });
         console.log();
    }catch(error:any){
        console.error('error:' , error.message);
    }

        console.log('\nTEST 3: Batch Relationship Extraction\n');

    const texts = [
    'EGFR gene mutations cause lung cancer.',
    'Gefitinib treats EGFR-positive lung cancer by inhibiting EGFR protein.',
    'Insulin therapy treats Diabetes mellitus.'
    ];
    try{
        const startTime=Date.now();
        const results = await extractor.extractBatch(texts);
        const duration = ((Date.now() - startTime) / 1000).toFixed(2);

        console.log(` Processed ${texts.length} texts in ${duration}s:\n`);

        results.forEach((relationships, idx) => {
        console.log(`Text ${idx + 1}: "${texts[idx]}"`);
        relationships.forEach(rel => {
        console.log(`   ${rel.source} --[${rel.relationship}]--> ${rel.target}`);
         });
      console.log();
         });
    }catch(error:any){
        console.error('Error:',error.message);
    }
    console.log('🎉 Relationship extraction testing complete!\n');

}
testRelationshipExtraction();