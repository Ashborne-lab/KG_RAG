import { createKG } from '../wrappers/GenericKG.js';

async function medicalTimelineDemo() {
  console.log(' MEDICAL TIMELINE DEMO\n');
  
  
  const kg = createKG('medical');
  
  
  const patientId = kg.addTemporalEntity('Patient', 
    { name: 'Himanshu singh', age: 20 },
    { timestamp: new Date('2024-01-01').getTime() }
  );
  
  
  const diagnosisId = kg.addTemporalEntity('Disease',
    { name: 'Hypertension' },
    { timestamp: new Date('2024-01-15').getTime() }
  );
  
  kg.addTemporalRelationship('has_condition', patientId, diagnosisId, {}, 
    { timestamp: new Date('2024-01-15').getTime() }
  );
  
  // Treatment started (Feb 1, 2024)
  const drugId = kg.addTemporalEntity('Chemical',
    { name: 'Lisinopril', dose: '10mg' },
    { timestamp: new Date('2024-02-01').getTime() }
  );
  
  kg.addTemporalRelationship('treats', drugId, diagnosisId, {},
    { timestamp: new Date('2024-02-01').getTime() }
  );
  
  // Side effect appeared (Feb 15, 2024)
  const sideEffectId = kg.addTemporalEntity('Disease',
    { name: 'Dry Cough' },
    { timestamp: new Date('2024-02-15').getTime() }
  );
  
  kg.addTemporalRelationship('causes', drugId, sideEffectId, {},
    { timestamp: new Date('2024-02-15').getTime() }
  );
  
//quereis
  console.log('QUERY 1: What happened BEFORE treatment started?\n');
  const beforeTreatment = kg.getEventsBefore(
    new Date('2024-02-01').getTime()
  );
  beforeTreatment.forEach(event => {
    console.log(`  - ${event.label}: ${event.props.name}`);
  });
  
  console.log('\n QUERY 2: What happened AFTER treatment started?\n');
  const afterTreatment = kg.getEventsAfter(
    new Date('2024-02-01').getTime()
  );
  afterTreatment.forEach(event => {
    console.log(`  - ${event.label}: ${event.props.name}`);
  });
  
  console.log('\n QUERY 3: Full timeline (Jan-March 2024)\n');
  const timeline = kg.getTimeline(
    new Date('2024-01-01').getTime(),
    new Date('2024-03-31').getTime()
  );
  timeline.forEach(event => {
    const date = new Date(event.timestamp).toLocaleDateString();
    console.log(`  ${date}: ${event.label} - ${event.props.name}`);
  });
  
  console.log('\n QUERY 4: Did drug cause side effect?\n');
  const causal = kg.findCausalSequence(drugId, sideEffectId);
  if (causal.isCausal) {
    const days = Math.floor(causal.timeDiff! / (1000 * 60 * 60 * 24));
    console.log(` YES! Side effect appeared ${days} days after drug started.`);
  } else {
    console.log(`  NO causal relationship found.`);
  }
  
  console.log('\n Temporal queries working!\n');
}

medicalTimelineDemo();
