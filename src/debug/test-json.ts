import { readFileSync } from 'fs';
import { join } from 'path';

const dataPath = join(process.cwd(), 'data', 'hotpotqa', 'hotpot_dev_distractor_v1.json');

console.log('📂 Reading file:', dataPath);

try {
  const content = readFileSync(dataPath, 'utf-8');
  console.log('✅ File size:', (content.length / 1024 / 1024).toFixed(2), 'MB');
  
  console.log('\n📝 First 1000 characters:');
  console.log(content.substring(0, 1000));
  
  console.log('\n\n🔍 Parsing JSON...');
  const data = JSON.parse(content);
  
  console.log('✅ JSON parsed successfully!');
  console.log('Type:', typeof data);
  console.log('Is Array:', Array.isArray(data));
  
  if (Array.isArray(data)) {
    console.log('Array length:', data.length);
    
    if (data.length > 0) {
      console.log('\n📋 First question structure:');
      console.log(JSON.stringify(data[0], null, 2));
    }
  } else {
    console.log('Data is an object with keys:', Object.keys(data));
  }
  
} catch (error) {
  console.error('❌ Error:', error);
}
