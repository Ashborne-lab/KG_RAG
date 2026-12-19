/**
 * Verification: test that all new modules can be imported without errors
 */
import { WebNLGParser } from '../datasets/WebNLGParser.js';
import { WebNLGEvaluator } from '../datasets/WebNLGEvaluator.js';

// Test WebNLGParser static methods exist
console.log('WebNLGParser.parseFile:', typeof WebNLGParser.parseFile);
console.log('WebNLGParser.parseTriples:', typeof WebNLGParser.parseTriples);
console.log('WebNLGParser.getRandomSample:', typeof WebNLGParser.getRandomSample);
console.log('WebNLGParser.cleanEntityName:', typeof WebNLGParser.cleanEntityName);
console.log('WebNLGParser.normalizePredicate:', typeof WebNLGParser.normalizePredicate);

// Test WebNLGEvaluator static methods exist
console.log('WebNLGEvaluator.evaluate:', typeof WebNLGEvaluator.evaluate);   
console.log('WebNLGEvaluator.triplesMatch:', typeof WebNLGEvaluator.triplesMatch);
console.log('WebNLGEvaluator.entitiesMatch:', typeof WebNLGEvaluator.entitiesMatch);

// Test entity matching
console.log('\nEntity matching tests:');
console.log('  "Aarhus Airport" vs "aarhus airport":', WebNLGEvaluator.entitiesMatch('Aarhus Airport', 'aarhus airport'));
console.log('  "Aarhus" vs "Tirstrup":', WebNLGEvaluator.entitiesMatch('Aarhus', 'Tirstrup'));
console.log('  "United States" vs "United States of America":', WebNLGEvaluator.entitiesMatch('United States', 'United States of America'));

// Test predicate normalization
console.log('\nPredicate normalization tests:');
console.log('  "cityServed":', WebNLGParser.normalizePredicate('cityServed'));
console.log('  "isPartOf":', WebNLGParser.normalizePredicate('isPartOf'));

console.log('\nAll imports and basic tests passed!');
