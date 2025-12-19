import type { GraphSnapshot } from "../../types.js";
import type { ValidationResult } from "../story/validators.js";

export interface validationResult{
    valid:boolean,
    errors:string[],
    warnings:string[]
};

export class MedicalValidator{

    //Rule 1: Every gene must Encode a protein

    static validateGeneEncodesProtein(snapshot:GraphSnapshot): validationResult{
        const errors:string[]=[];
        const warnings:string[]=[];

        const genes= snapshot.nodes.filter(n=>n.label === 'Gene');
        const encodesEdges =snapshot.edges.filter(e=>e.label ==='encodes');

        const geneWithProteins=new Set(encodesEdges.map(e=>e.from));

        for (const gene of genes){
            if(!geneWithProteins.has(gene.id)){
                warnings.push(
                    `Gene "${gene.props.name}" doesn't encode any protein(might be non coding RNA)`
                );
            }
        }
        return{
            valid:true,
            errors,
            warnings
        };

    }

    //Rule 2: All drugs must interact with some disease

    static validateDrugHasTarget(snapshot:GraphSnapshot) : validationResult
{
    const errors:string[]=[];
    const warnings:string[]=[];

    const drugs =snapshot.nodes.filter(d=>d.label === 'Drug');
    const targetEdges = snapshot.edges.filter(e=>e.label === 'targets');
    const treatEdges = snapshot.edges.filter(e=>e.label==='treats');

    const drugsWithTargets = new Set(targetEdges.map(e=>e.from));
    const drugsWithTreatments = new Set(treatEdges.map(e=>e.from));

    for(const drug of drugs){
        const hasTarget = drugsWithTargets.has(drug.id);
        const hasTreatment  = drugsWithTreatments.has(drug.id);

        if(!hasTarget && !hasTreatment){
            warnings.push(
                `Durg ${drug.props.name} has no known target or disease treatment`
            )
        }
        else if(!hasTarget && hasTreatment){
            warnings.push(
                `Drug ${drug.props.name} treats disease but mechanism (Target) unknown`
            );
        }
    }
    return {
        valid:true,
        errors,
        warnings
    };

}
// Rule 3: No circular gene regulation,
// Gene A cannot regulates itself

    static validateNoCircularRegulation(snapshot:GraphSnapshot): validationResult{
        const errors: string[] = [];
        const warnings: string[] = [];

        const regulatesEdges = snapshot.edges.filter(e=>e.label==='regulates');
        for(const edge of regulatesEdges){
            if(edge.from === edge.to){
                errors.push(`Circular regulation detected: Gene/Protein regulates itself (${edge.from}`);
            }
        }

        //checking for A->B->A

    const regulationMap =new Map<string,Set<string>>();
    for(const edge of regulatesEdges){
        if(!regulationMap.has(edge.from)){
            regulationMap.set(edge.from,new Set());
        }
        regulationMap.get(edge.from)!.add(edge.to);
    }

    for (const [nodeA ,targetsOfA] of regulationMap.entries()){
        for(const nodeB of targetsOfA){
            const targetsOfB=regulationMap.get(nodeB);
            if(targetsOfB && targetsOfB.has(nodeA)){
                const nodeAData  = snapshot.nodes.find(n=> n.id=nodeA);
                const nodeBData=snapshot.nodes.find(n=>n.id=nodeB);
                warnings.push(
            `Circular regulation: ${nodeAData?.props.name} ⇄ ${nodeBData?.props.name}`
          );
            }
        }
    } 
    return{
        valid:errors.length===0,
        errors,
        warnings
    };

    }

    //Rule 4: Disease treatments must target relevant biology

    static validTreatmentMechanism(snapshot:GraphSnapshot): ValidationResult{
        const errors:string[]=[];
        const warnings:string[]=[];

        const treatEdges = snapshot.edges.filter(e=>e.label==='treats');
        const causesEdges =snapshot.edges.filter(e=>e.label==='causes');
        const targetEdges = snapshot.edges.filter(e=>e.label==='targets');

        const diseaseCauses = new Map<string, Set<string>>();
        causesEdges.forEach(e =>{
            if(!diseaseCauses.has(e.to)){
                diseaseCauses.set(e.to,new Set());
            }
            diseaseCauses.get(e.to)!.add(e.from);
        });
        const drugTargets =new Map<string,Set<string>>();
        targetEdges.forEach(e=>{
            if(!drugTargets.has(e.from)){
                drugTargets.set(e.from,new Set());
            }
            drugTargets.get(e.from)!.add(e.from);
        });

        for(const treatEdge of treatEdges){
            const drugId =treatEdge.from;
            const diseaseId = treatEdge.to;
            const causes=diseaseCauses.get(diseaseId);
            const targets = drugTargets.get(drugId);

            if(causes && targets){
                const overlap=[...causes].some(cause=>targets.has(cause));

                if(!overlap){
                     const drug = snapshot.nodes.find(n => n.id === drugId);
                     const disease = snapshot.nodes.find(n => n.id === diseaseId);
                     warnings.push(
                             `Drug "${drug?.props.name}" treats "${disease?.props.name}" ` +
                             `but doesn't target known disease causes (mechanism unclear)`
                            );
                }
            }
        }
        return {
            valid:true,errors,warnings
        };
    }
    //Run all medical Validators

    static validateAll(snapshot:GraphSnapshot): validationResult{
        const results=[
            this.validTreatmentMechanism(snapshot),
            this.validateDrugHasTarget(snapshot),
            this.validateGeneEncodesProtein(snapshot),
            this.validateNoCircularRegulation(snapshot)
        ];

        const allErrors  =results.flatMap(r=>r.errors);
        const allWarnings = results.flatMap(r=>r.warnings);

        return{
            valid:allErrors.length===0,
            errors:allErrors,
            warnings:allWarnings
        };
    }

}