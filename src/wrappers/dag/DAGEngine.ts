import { GraphEngine } from "../../GraphEngine.js";
import type { NodeId,EdgeId, Node } from "../../types.js";
import type {
    TaskProps,
    DataAssetProps,
    ConditionProps,
    ScheduleProps
} from './dag-types.js';
import { DAGValidator } from './validators.js';


export class DAGEngine{
    private engine=new GraphEngine();

    constructor(){
        this.engine=new GraphEngine();
    }
    addTask(props:TaskProps):NodeId{
        console.log(`Adding task : ${props.name}`);

        return this.engine.createNode({
            label:'Task',
            props:props as unknown as Record<string,unknown>
        });
    }
    addDataAsset(props: DataAssetProps): NodeId {
    console.log(` Adding data asset: ${props.name}`);
    
    return this.engine.createNode({
      label: 'DataAsset',
      props: props as unknown as Record<string, unknown>
    });
  }


    addCondition(props: ConditionProps): NodeId {
    console.log(`Adding condition: ${props.name}`);
    
    return this.engine.createNode({
      label: 'Condition',
      props: props as unknown as Record<string, unknown>
    });
  }

    addSchedule(props: ScheduleProps): NodeId {
    console.log(` Adding schedule: ${props.name}`);
    
    return this.engine.createNode({
      label: 'Schedule',
      props: props as unknown as Record<string, unknown>
    });
  }


  // DAG RELATIONSHIP CREATORS


    taskDependsOn(
        taskId:NodeId,
        dependsOnTaskId:NodeId,
        reason?:string
    ):EdgeId{
        return this.engine.createEdge({
            to:taskId,
            from:dependsOnTaskId,
            label:'depends_on',
            props:{reason}
        });
    };

    taskProduces(
        taskId:NodeId,
        datasAssetId:NodeId,
        format?:string
    ): EdgeId{
        return this.engine.createEdge({
            from:taskId,
            to:datasAssetId,
            label:'produces',
            props:{format}
        });
    };

    taskConsumes(
    taskId: NodeId,
    dataAssetId: NodeId,
    required?: boolean
  ): EdgeId {
    return this.engine.createEdge({
      from: taskId,
      to: dataAssetId,
      label: 'consumes',
      props: { required: required ?? true }
    });
  }

    conditionTriggers(
        conditionId:NodeId,
        taskId:NodeId,
        When?: 'true' | 'false'
    ) : EdgeId{
        return this.engine.createEdge({
            from:conditionId,
            to:taskId,
            label:'triggers',
            props:{When:When ?? 'true'}
        });
    }

    schedules(
        scheduleId:NodeId,
        taskId:NodeId
    ): EdgeId{
        return this.engine.createEdge({
            from:scheduleId,
            to:taskId,
            label:'scheduled_by',
            props:{}
        });
    }

    // DAG queries

    //1.Get all tasks depends on this task
    
    getDownStreamTasks(taskId:NodeId):NodeId[]{
        return this.engine.neighbors(taskId,{
            direction:'outbound',
            edgeLabel:'depends_on'
        });
    }

    //2.  Get all tasks this task depends on 

    getUpStreamTasks(taskID:NodeId):NodeId[]{
        return this.engine.neighbors(taskID,{
            direction:'inbound',
            edgeLabel:'depends_on'
        });
    }
    //All data assets produced by task
     getTaskOutputs(taskId: NodeId): NodeId[] {
    return this.engine.neighbors(taskId, {
      direction: 'outbound',
      edgeLabel: 'produces'
    });
  }
    // Get all datasets consumed by a task

    getTaskInputs(taskId: NodeId): NodeId[] {
    return this.engine.neighbors(taskId, {
      direction: 'outbound',
      edgeLabel: 'consumes'
    });
     }

    //Execution Order

    getExecutionOrder():NodeId[]{
        const snapshot=this.engine.toJSON();
        const tasks =snapshot.nodes.filter(n=>n.label==='Task');
        const dependsEdges =snapshot.edges.filter(e=>e.label==='depends_on');

        const dependencies = new Map<NodeId,Set<NodeId>>();
        const inDegree = new Map<NodeId,number>();

        tasks.forEach(task=>{
            dependencies.set(task.id,new Set());
            inDegree.set(task.id,0);
        });

        dependsEdges.forEach(edge=>{
            dependencies.get(edge.from)?.add(edge.to);
            inDegree.set(edge.to,(inDegree.get(edge.to) || 0)+1);
        });

        const queue:NodeId[]=[];
        const result:NodeId[]=[];

        inDegree.forEach((degree,taskId)=>{
            if(degree === 0) queue.push(taskId);
        });

        while(queue.length>0){
            const current=queue.shift()!;
            result.push(current);

            dependencies.get(current)?.forEach(dependent =>{
                const newDegree = (inDegree.get(dependent) || 0)-1;
                inDegree.set(dependent,newDegree);
                if(newDegree===0)queue.push(dependent);
            });
        }

        if (result.length !== tasks.length) {
        throw new Error('Cycle detected in DAG! Cannot compute execution order.');
        }

    return result;
    }
    getEngine(): GraphEngine {
    return this.engine;
  }

    getNode(id: NodeId) {
    return this.engine.getNode(id);
  }

    toJSON() {
    return this.engine.toJSON();
  }

    fromJSON(snapshot: any) {
    return this.engine.fromJSON(snapshot);
  }

  validate() {
    const snapshot = this.engine.toJSON();
    return DAGValidator.validateAll(snapshot);
  }
}