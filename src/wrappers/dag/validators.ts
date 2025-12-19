import type {GraphSnapshot} from '../../types.js';
import type { validationResult } from '../medical/validators.js';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
};

export class DAGValidator{


    static validateAcyclic(snapshot:GraphSnapshot):ValidationResult{
        const errors: string[] = [];
        const warnings: string[] = [];

        const tasks =snapshot.nodes.filter(n=>n.label==='Task');
        const dependsEdges=snapshot.edges.filter(e=>e.label==='depends_on');

        const inDegree=new Map<string,number>();
        const dependencies=new Map<string,Set<string>>();

        tasks.forEach(task=>{
            inDegree.set(task.id,0);
            dependencies.set(task.id,new Set());
        });

        dependsEdges.forEach(edge=>{
            dependencies.get(edge.from)?.add(edge.to);
            inDegree.set(edge.to,(inDegree.get(edge.to) ||0)+1);
        });

         const queue: string[] = [];
        inDegree.forEach((degree, taskId) => {
        if (degree === 0) queue.push(taskId);
        });

        let processed=0;
        while(queue.length > 0){
            const current=queue.shift()!;
            processed++;

            dependencies.get(current)?.forEach(dependent=>{
                const newDegree = (inDegree.get(dependent) || 0) - 1;
            inDegree.set(dependent, newDegree);
             if (newDegree === 0) queue.push(dependent);
            })
        }
         if (processed !== tasks.length) {
      errors.push(
        `Cycle detected in DAG! ${tasks.length - processed} task(s) form a cycle. ` +
        `This makes execution order impossible.`
      );
    }
    return { valid: errors.length === 0, errors, warnings };
        
    }

    static validateConnectivity(snapshot:GraphSnapshot):ValidationResult{
        const errors : string[] =[];
        const warnings:string[]=[];


        const tasks= snapshot.nodes.filter(n=>n.label==='Task');
        const edges=snapshot.edges;

        const connectedTasks= new Set<string>();
        edges.forEach(edge=>{
            connectedTasks.add(edge.from);
            connectedTasks.add(edge.to);
        });

        for(const task of tasks){
            if(!connectedTasks.has(task.id)){
                warnings.push(`Orphaned task : -${task.props.name} has no dependencies or output`);
            }
        }
        return {valid:true,errors,warnings};
    }
    // Tasks should have inut and outputs
    static validateDataFlow(snapshot:GraphSnapshot):ValidationResult{
        const errors:string[]=[];
        const warnings:string[]=[];

        const tasks =snapshot.edges.filter(n=>n.label==='Task');
        const consumesEdges=snapshot.edges.filter(e=>e.label==='consumes');
        const producesEdges=snapshot.edges.filter(e=>e.label==='produces');


        const tasksWithInputs = new Set(consumesEdges.map(e=>e.from));
        const tasksWithOutputs=new Set(producesEdges.map(e=>e.to));

        for(const task of tasks){
            if(!tasksWithInputs.has(task.id)&& !tasksWithOutputs.has(task.id)){
                warnings.push(`Task ${task.props.name} has no data inputs or outputs`);
            }
        }
        return {valid:true,errors,warnings};
    }

    //Run all DAG validators

    static validateAll(snapshot:GraphSnapshot):ValidationResult{
        const results=[
            this.validateAcyclic(snapshot),
            this.validateConnectivity(snapshot),
            this.validateDataFlow(snapshot)
        ];
        const allErrors=results.flatMap(r=> r.errors);
        const allWarnings=results.flatMap(r=> r.warnings);

        return {
            valid:allErrors.length===0,
            errors:allErrors,
            warnings:allWarnings
        };
    }
}