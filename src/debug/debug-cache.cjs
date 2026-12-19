const fs = require('fs');
const c = JSON.parse(fs.readFileSync('.groq_cache.json', 'utf-8'));
const vals = Object.values(c);
const p = JSON.parse(vals[0]);
const content = p.content || '';

console.log('Has "relationships" key:', content.includes('"relationships"'));
console.log('Has JSON object:', content.includes('{'));

// Look for any JSON-like structure
const relMatch = content.match(/\{[\s\S]*"relationships"\s*:\s*\[/);
console.log('Regex match found:', !!relMatch);

// Check if content ends with JSON
const lastBrace = content.lastIndexOf('}');
console.log('Last } at position:', lastBrace, 'out of', content.length);

// Show last 500 chars to see if JSON appears at the end
console.log('\n--- LAST 500 CHARS ---');
console.log(content.substring(content.length - 500));
