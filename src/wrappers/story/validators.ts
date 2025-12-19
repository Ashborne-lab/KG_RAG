
import type { GraphSnapshot, Node, Edge } from "../../types.js";

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export class StoryValidator {
  static validateTimeline(snapshot: GraphSnapshot): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    const events = snapshot.nodes.filter((n: Node) => n.label === 'Event');
    const causesEdges = snapshot.edges.filter((e: Edge) => e.label === 'causes');

    for (const edge of causesEdges) {
      const causeEvent = events.find((e: Node) => e.id === edge.from);
      const effectEvent = events.find((e: Node) => e.id === edge.to);

      if (!causeEvent || !effectEvent) continue;

      const causeTime = causeEvent.props.timestamp as string;
      const effectTime = effectEvent.props.timestamp as string;

      //If both have timestaps,cause must be before effect
        if(causeTime && effectTime){
            if(new Date(causeTime) > new Date(effectTime)){
                errors.push(
                    `Timeline violation: "${causeEvent.props.name}" (${causeTime})`+
                    `Causes "${effectEvent.props.name}" (${effectTime}) , but occurs
                    After it .`
                );
            }
        }else{
        warnings.push(`Missing Timestamp for causality : "${causeEvent.props.name}" -> "${effectEvent.props.name}"`);
    }

    } 
    return {
        valid:errors.length===0,
        errors,
        warnings
    };   
  }

  static validateConnectivity(snapshot : GraphSnapshot) :ValidationResult{
    const errors : string[]=[];
    const warnings:string[]=[];

    const connectedNodes=new Set<string>();
    for(const edge of snapshot.edges){
        connectedNodes.add(edge.from);
        connectedNodes.add(edge.to);
    }

    //Orphan nodes (' ')

    for(const nodes of snapshot.nodes){
        if(!connectedNodes.has(nodes.id)){
            warnings.push(
                `Orphaned ${nodes.label}: "${nodes.props.name}" has no connections`
            );
        }
    }
    return{
        valid:true,
        errors,
        warnings
    };
  }

  // Checking If all events have Locations

  static validateEventLocations(snapshot:GraphSnapshot) : ValidationResult{
    const errors:string[]=[];
    const warnings:string[]=[];

    const events = snapshot.nodes.filter((n:Node)=> n.label ==='Event');
    const occursAtEdges = snapshot.edges.filter((e:Edge)=> e.label==='occurs_at');

    const eventWithLocations = new Set(
        occursAtEdges.map(e=>e.from)
    );
    for (const event of events){
        if(!eventWithLocations.has(event.id)){
            warnings.push(`Event "${event.props.name}" has no loaction specified`);
        }
    }
    return{
        valid:true,
        errors,
        warnings
    };
  }


  // run all validators

  static validateAll(snapshot: GraphSnapshot) : ValidationResult{
    const results = [
        this.validateTimeline(snapshot),
        this.validateConnectivity(snapshot),
        this.validateEventLocations(snapshot)
    ];
    const allErrors =results.flatMap(r=>r.errors);
    const allWarnings=results.flatMap(r=>r.warnings);

    return{
        valid:allErrors.length===0,
        errors:allErrors,
        warnings:allWarnings
    };
  }
  
} 