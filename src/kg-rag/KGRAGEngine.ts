import type { GraphEngine } from "../GraphEngine.js";
import type {NodeId,Subgraph} from "../types.js";
import  { QueryParser,type ParsedQuery } from "./QueryParser.js";
import { MockVectorStore,type vectorResult } from "./MockVectorStore.js";

export interface RAGContext{
query:string;
graphContext:Subgraph,
vectorResults:vectorResult[],
metadata:{
    seedNodes:NodeId[],
    expansionDepth:number,
    totalNodes:number
};
}

//KG-RAG engine hybrid retreival

export class KGRAGEngine{
    private graphEngine : GraphEngine;
    private vectorStore:MockVectorStore;

    constructor(graphEngine:GraphEngine){
        this.graphEngine=graphEngine;
        this.vectorStore=new MockVectorStore();
    }

    indexNode(nodeId:NodeId,text:string,metadata:Record<string,unknown> = {}){
        this.vectorStore.addDocument(nodeId,text,metadata);

    }

    //L1 :  Graph xpansion

    private expandGraph(seedIds:NodeId[],depth:number=2):Subgraph{
        console.log(`L1 expanding  from ${seedIds.length} seeds, depth ${depth}`);

        return this.graphEngine.subgraph(seedIds,{
            depth,
            maxNodes:50
        });
    }

    //L2 : Vector routing

    private routeVectorSearch(
        query:string,
        graphContext:Subgraph,
    ):vectorResult[]{
        console.log(`L2: Vector search with metadata filter`);

        const nodeIds=graphContext.nodes.map(n=>n.id);
        const metadataFilter={
            nodeId:nodeIds
        };
        return this.vectorStore.search(query,metadataFilter,5);
    }

    private assembleContext(
        query:string,
        parsedQuery:ParsedQuery,
        graphContext:Subgraph,
        vectorResults:vectorResult[]
    ): RAGContext{
        console.log(`Assembling context Bundle`);

        return {
            query,
            graphContext,
            vectorResults,
            metadata:{
                seedNodes:parsedQuery.seeds,
                expansionDepth:2,
                totalNodes:graphContext.nodes.length
            }
        };
    }

    // MaiN  retreival piPeline
    retrieve(query:string):RAGContext{
        console.log(`KG-RAG pipeline ${query}\n`);

        const allNodes=this.graphEngine.toJSON().nodes.map(n=>({
            id:n.id,
            name:(n.props.name || '') as string,
            label:n.label
        }));

        const parsedQuery = QueryParser.parse(query,allNodes);
        console.log(`Parsed: ${parsedQuery.seeds.length} seeds,intent: ${parsedQuery.intent}`);
        if(parsedQuery.seeds.length === 0){
            console.warn(`No seeds found ,falling back to keyword search`);
        }
        const graphContext  = this.expandGraph(parsedQuery.seeds,2);
        const vectorResults=this.routeVectorSearch(query,graphContext);

        const context = this.assembleContext(query,parsedQuery,graphContext,vectorResults);

        console.log(`\n context ready :${context.graphContext.nodes.length} nodeas and 
            ${vectorResults.length} vector results`);

            return context;
    }

    formatForLLM(context:RAGContext) :string{
        let prompt =`query:${context.query}\n\n`;
        prompt+=`===knowlwedge graph context===\n`;

        prompt+=`Entities (${context.graphContext.nodes.length}):\n`;

        for (const node of context.graphContext.nodes){
            prompt+=`-${node.props.name} -(${node.label})\n`;

        }
        prompt += `\nRelationships (${context.graphContext.edges.length}) : \n`;
        for(const edge of context.graphContext.edges){
            const from =context.graphContext.nodes.find(n=>n.id===edge.from);
            const to = context.graphContext.nodes.find(n=>n.id===edge.to);
            prompt += `${from?.props.name} -- [${edge.label}] -->${to?.props.name}\n`;
        }

        prompt += `\n=== Relevant Documents ===\n`;
        for(const result of context.vectorResults){
            prompt += `[score: ${result.score.toFixed(2)}] ${result.text}\n\n`;
        }
        
        
        return prompt;
    }

}