import { GraphEngine } from "../../GraphEngine.js";
import type {NodeId,EdgeId, Node } from "../../types.js";
import type {
    GeneProps,
    ProteinProps,
    DiseaseProps,
    DrugProps,
    PathwayProps,
    OrganProps
} from "./medical-types.js";
import { MedicalValidator } from "./validators.js";

// Medical Knowledge Graph wrapper

export class MedicalKG{
    private engine:GraphEngine;

    constructor(){
        this.engine=new GraphEngine();
    }

    addGene(props: GeneProps):NodeId{
        console.log(`Adding gene: ${props.name}`);

        return this.engine.createNode({
            label:'Gene',
            props:props as unknown as Record<string,unknown>
        });
    }

    addProtein(props:ProteinProps):NodeId{
        console.log(`Adding protein: ${props.name}`);
        return this.engine.createNode({
            label:'Protein',
            props: props as unknown as Record<string,unknown>
        });
    }

    addDisease(props:DiseaseProps):NodeId{
        console.log(`Adding disease : ${props.name}`);
        return this.engine.createNode({
            label:'Disease',
            props:props as unknown as Record<string,unknown>
        });
    }

    addDrug(props: DrugProps): NodeId {
    console.log(` Adding drug: ${props.name}`);
    
    return this.engine.createNode({
      label: 'Drug',
      props: props as unknown as  Record<string, unknown>
    });
    }

    //Biological pathways

    addPathway(props:PathwayProps):NodeId{
        console.log(`Adding pathway : ${props.name}`);
        return this.engine.createNode({
            label:'Pathway',
            props: props as unknown as Record<string,unknown>
        });
    }

    addOrgan(props:OrganProps):NodeId{
        console.log(`Adding organ : ${props.name}`);
        return this.engine.createNode({
            label:'Organ',
            props:props as unknown as Record<string,unknown>
        });
    }

    //Medical Relationship  creators

    geneEncodes(geneId:NodeId,proteinId:NodeId,props:string):EdgeId{
        return this.engine.createEdge({
            from:geneId,
            to:proteinId,
            label:'encodes',
            props:{props}
        });
    }

    proteinInteractsWith(
        protein1Id:NodeId,
        protein2Id:NodeId,
        interactionType?:string
    ): EdgeId{
        return this .engine.createEdge({
            from:protein1Id,
            to:protein2Id,
            label:'interacts_with',
            props:{type:interactionType}
        });
    }

    causes(causeId:NodeId,diseaseId:NodeId,mechanism:string):EdgeId{
        return this.engine.createEdge({
            from:causeId,
            to:diseaseId,
            label:'causes',
            props:{mechanism}
        });
    }
    treats(
    drugId: NodeId,
    diseaseId: NodeId,
    efficacy?: string
  ): EdgeId {
    return this.engine.createEdge({
      from: drugId,
      to: diseaseId,
      label: 'treats',
      props: { efficacy }
    });
  }
  targets(
    drugId:NodeId,proteinId:NodeId,bindingSite?:string
  ):EdgeId{
    return this.engine.createEdge({
        from:drugId,
        to:proteinId,
        label:'targets',
        props:{bindingSite}
    });
  }

  associatedWith(
    geneId:NodeId,diseaseId:NodeId,evidence?:string
  ): EdgeId{
    return this.engine.createEdge({
    from:geneId,
    to:diseaseId,
    label:'associated_with',
    props:{evidence}
  });
}


// Medical queries
    getGeneProteins(geneId:NodeId):NodeId[]{
        return this.engine.neighbors(geneId,{
            direction:'outbound',
            edgeLabel:'encodes'
        });
    }

    getGeneDisease(geneId:NodeId):NodeId[]{
        return this.engine.neighbors(geneId,{
            direction:'outbound',
            edgeLabel:'associated_with'
        });
    }
    // All drugs that treat a disease
    getDiseaseTreatments(diseaseId:NodeId):NodeId[]{
        return this.engine.neighbors(diseaseId,{
            direction:'inbound',
            edgeLabel:'treats'
        });
    }

    getDiseaseContext(diseaseId:NodeId,depth:number =2){
        return this.engine.subgraph([diseaseId],{
            depth,
            maxNodes:50
        });
    }

// Expose core Engine


     getEngine():GraphEngine{
        return this.engine;
     }
     getNode(id:NodeId){
        return this.engine.getNode(id);
     }

    toJSON(){
        return this.engine.toJSON;
    }
    fromJSON(snapshot:any){
        return this.engine.fromJSON(snapshot);
    }

    validate(){
        const snapshot=this.engine.toJSON();
        return MedicalValidator.validateAll(snapshot);
    }

}
