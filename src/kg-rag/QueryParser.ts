import type { NodeId } from "../types.js";

// Parsed query with extracted entities

export interface ParsedQuery{
    originalQuery:string,
    intent:string,
    seeds:NodeId[],
    keywords:string[]
};

export class QueryParser{
    //Extract potental entity names from query

    static extractMentions(query:string):string[]{
        const words = query.match(/[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*/g) || []
        return words;
    }

    static parse(
        query:string,
        availableNodes:Array<{id:NodeId;name:string;label:string}>
    ): ParsedQuery{
        const mentions = this.extractMentions(query.toLowerCase());
        const queryLower = query.toLowerCase();


        const seeds:NodeId[]=[];
        for(const node of availableNodes){
            const nameLower = (node.name || '').toLowerCase();
            if(queryLower.includes(nameLower)){
                seeds.push(node.id);
            }
        }
            let intent ='explain';  //by default

            if(queryLower.includes('compare') || queryLower.includes('difference')){
                intent ='compare';
            }else if(queryLower.includes('who') || queryLower.includes('what')){
                intent = 'define';
            }

            const stopWords =['the','is','at,are','on','about','tell','me'];
            const keywords = query.toLowerCase().split(/\s+/).filter(
                w=> !stopWords.includes(w) && w.length >3
            );

          return {
                originalQuery:query,
                seeds,
                intent,
                keywords
            };  

        
    
    }
}