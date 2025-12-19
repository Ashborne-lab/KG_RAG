import {GraphEngine} from "../../GraphEngine.js";
import type {NodeId,EdgeId} from "../../types.js";
import { StoryValidator } from "./validators.js";
import type {
    CharacterProps,
    EventProps,
    LocationProps,
    ArcProps
} from  "./story-types.js"

export class StoryGraphEngine {
    private engine : GraphEngine;


    constructor(){
        this.engine=new GraphEngine();
    }

    // adda a character to the story

    addCharacter(props:CharacterProps): NodeId{
         console.log(`📖 Adding character: ${props.name}`);
        return this.engine.createNode({
            label:'character',
            props : props as unknown as Record<string,unknown>
        });
    }
    addEvent(props:EventProps): NodeId{
         console.log(`📖 Adding event: ${props.name}`);
         return this.engine.createNode({
            label:'Event',
            props:props as unknown as Record<string,unknown>
         });
    }
    // Add a location to the story

    addLocation(props:LocationProps):NodeId{
         console.log(`📖 Adding Location: ${props.name}`);
         return this .engine.createNode({
            label:'Location',
            props:props as unknown as Record<string,unknown>
         });
    }

    addArc(props:ArcProps): NodeId{
         console.log(`📖 Adding Arc: ${props.name}`);

         return this.engine.createNode({
            label:'Arc',
            props:props as unknown as Record<string,unknown>

         });
    }


  // STORY-SPECIFIC RELATIONSHIP CREATORS
    characterParticipatesIn(
        characterId:NodeId,
        eventId:NodeId,
        role?:string
    ): EdgeId{
        return this.engine.createEdge({
            from:characterId,
            to:eventId,
            label:'participates_in',
            props:{role}
        });
    }

    eventOccursAt(
        eventId :NodeId,
        locationId:NodeId,
        details:string
    ): EdgeId{
        return this.engine.createEdge({
            from:eventId,
            to:locationId,
            label:'occurs_at',
            props:{details}
        });
    }

    eventcause(
        causeEventId : NodeId,
        effectEventId:NodeId,
        explanation?:string
    ) : EdgeId{

        return this.engine.createEdge({
            from:causeEventId,
            to:effectEventId,
            label:'causes',
            props:{explanation}
        });
    }

    // STORY-SPECIFIC QUERIES

    // get all event a character participates in

    getCharacterevents(characterId:NodeId) : NodeId[]{
        return this.engine.neighbors(characterId,{
            direction:'outbound',
            edgeLabel:'participates_in'
        }) ;  
    }

    //get all characters in an event

    getEventParticipants(eventId:NodeId) : NodeId[]{
        return this.engine.neighbors(eventId,{
            direction:'inbound',
            edgeLabel:'participates_in'
        });
    }

    // get hte location of an event

    getEventLocation(eventId:NodeId): NodeId | null{
       const locations= this.engine.neighbors(eventId,{
            direction:'outbound',
            edgeLabel:'occurs_at'
        });

        return locations[0] || null;
    }
    // Build story context around a character (for RAG!)

    getCharacterContext(characterId:NodeId ,depth:number = 2){
        return this.engine.subgraph([characterId],{
            depth,
            maxNodes:50
        });
    }

    //EXPOSE CORE ENGINE FEATURES

    getNode(id:NodeId){
        return this.engine.getNode(id);
    }

    toJSON(){
        return this.engine.toJSON();
    }

    fromJSON(snapshot:any){
        return this.engine.fromJSON(snapshot);
    }

    validate(){
  const snapshot = this.engine.toJSON();
  return StoryValidator.validateAll(snapshot);
}

}
