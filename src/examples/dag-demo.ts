import { DAGEngine } from "../wrappers/dag/DAGEngine.js";

async function main(){
    console.log(' DAG Engine Demo - ML Training Pipeline\n');

    const dag = new DAGEngine();

    const rawData =dag.addDataAsset({
        name:'raw_data.csv',
        type:'csv',
        path:'s3://bucket/raw_data.csv',
        size:1024000
    });

    const cleanedData = dag.addDataAsset({
    name: 'cleaned_data.csv',
    type: 'csv',
    path: 's3://bucket/cleaned_data.csv'
  });

  const trainedModel = dag.addDataAsset({
    name: 'model.pkl',
    type: 'model',
    path: 's3://bucket/model.pkl'
  });
  const metrics = dag.addDataAsset({
    name: 'metrics.json',
    type: 'json',
    path: 's3://bucket/metrics.json'
  });

  // 2. Tasks
  const cleanTask = dag.addTask({
    name: 'clean_data',
    description: 'Remove nulls, normalize features',
    executor: 'python',
    command: './scripts/clean.py',
    retries: 3
  });
  const trainTask = dag.addTask({
    name: 'train_model',
    description: 'Train RandomForest classifier',
    executor: 'python',
    command: './scripts/train.py',
    timeout: 3600
  });

  const evaluateTask = dag.addTask({
    name: 'evaluate_model',
    description: 'Calculate accuracy, F1 score',
    executor: 'python',
    command: './scripts/evaluate.py'
  });

  const deployTask = dag.addTask({
    name: 'deploy_model',
    description: 'Deploy to production API',
    executor: 'docker',
    command: 'docker push model:latest'
  });

  // 3. Conditions
  const accuracyCheck = dag.addCondition({
    name: 'check_accuracy',
    expression: 'accuracy > 0.85',
    type: 'threshold'
  });

  // 4. Schedule
  const dailySchedule = dag.addSchedule({
    name: 'daily_training',
    cron: '0 3 * * *',  // 3am daily
    enabled: true
  });

  // === Build Workflow Dependencies ===

  dag.taskConsumes(cleanTask, rawData);
  dag.taskProduces(cleanTask, cleanedData);
  
  dag.taskConsumes(trainTask, cleanedData);
  dag.taskProduces(trainTask, trainedModel);
  
  dag.taskConsumes(evaluateTask, trainedModel);
  dag.taskProduces(evaluateTask, metrics);

  // Task dependencies (execution order)
  dag.taskDependsOn(trainTask, cleanTask, 'Need cleaned data first');
  dag.taskDependsOn(evaluateTask, trainTask, 'Need trained model first');
  dag.taskDependsOn(deployTask, evaluateTask, 'Need evaluation before deploy');


  dag.conditionTriggers(accuracyCheck, deployTask, 'true');

  
  dag.schedules(dailySchedule, cleanTask);

  // === Query the DAG ===

  console.log(' DAG Queries:\n');

  // Q1: What does train_task depend on?
  const trainDeps = dag.getUpStreamTasks(trainTask);
  console.log('train_model depends on:');
  trainDeps.forEach(taskId => {
    const task = dag.getNode(taskId);
    console.log(`  - ${task?.props.name}`);
  });

  // Q2: What happens after clean_task?
  const cleanDownstream = dag.getDownStreamTasks(cleanTask);
  console.log('\nAfter clean_data:');
  cleanDownstream.forEach(taskId => {
    const task = dag.getNode(taskId);
    console.log(`  → ${task?.props.name}`);
  });

  // Q3: What does train_task produce?
  const trainOutputs = dag.getTaskOutputs(trainTask);
  console.log('\ntrain_model produces:');
  trainOutputs.forEach(assetId => {
    const asset = dag.getNode(assetId);
    console.log(`   ${asset?.props.name}`);
  });

  // Q4: Get execution order (topological sort)
  console.log('\n Execution Order:\n');
  
  try {
    const executionOrder = dag.getExecutionOrder();
    executionOrder.forEach((taskId, index) => {
      const task = dag.getNode(taskId);
      console.log(`  ${index + 1}. ${task?.props.name}`);
    });
  } catch (error: any) {
    console.error(` ${error.message}`);
  }

  console.log('\n DAG Demo Complete!');


  console.log('\n Running DAG validation');

  const validation =dag.validate();

  if (validation.valid) {
    console.log(' DAG is valid!');
  } else {
    console.log('DAG has errors:');
    validation.errors.forEach(err => console.log(`  - ${err}`));
  }

  if (validation.warnings.length > 0) {
    console.log('\n Warnings:');
    validation.warnings.forEach(warn => console.log(`  - ${warn}`));
  }

   console.log('\n Testing Cycle Detection:\n');

  const taskA = dag.addTask({ name: 'task_A' });
  const taskB = dag.addTask({ name: 'task_B' });
  const taskC = dag.addTask({ name: 'task_C' });

  // Create a cycle: A → B → C → A
  dag.taskDependsOn(taskB, taskA);
  dag.taskDependsOn(taskC, taskB);
  dag.taskDependsOn(taskA, taskC); // Cycle!

  const validation2 = dag.validate();
  
  if (!validation2.valid) {
    console.log(' Detected cycle:');
    validation2.errors.forEach(err => console.log(`  - ${err}`));
  }

}

main().catch(err=>console.log('Error:',err));