import {pipeline,type FeatureExtractionPipeline,Pipeline} from '@xenova/transformers';
import type { NodeId } from '../types.js';
export interface VectorResult{
    nodeId:NodeId;
    text:string;
    score:number;
    metadata:Record<string,unknown>
}

export class RealVectorStore{
    private documents:Map<NodeId,{text:string,embedding:number[],metadata:Record<string,unknown>}>;
    private embedder:FeatureExtractionPipeline | null;
    private modelName:string;
    private isInitialized:boolean;


    constructor(modelName:string = 'Xenova/all-MiniLM-L6-v2'){
    this.documents = new Map();
    this.embedder = null;
    this.modelName = modelName;
    this.isInitialized = false;
    }

    async initialize():Promise<void>{
        if(this.isInitialized) return;

        console.log(`Loading embedding model :${this.modelName}...`);
        this.embedder=await pipeline('feature-extraction',this.modelName);
        this.isInitialized = true;
        console.log(' Embedding model loaded!\n');
    }

private async embed (text:string):Promise<number[]>{
    if(!this.embedder){
        await this.initialize();
    }
    const output =await this.embedder!(text,{pooling:'mean',normalize:true});
    return Array.from(output.data as Float32Array);

}

async addDocument(nodeId:NodeId,text:string,metadata:Record<string,unknown> ={}
):Promise<void>{
const embedding = await this.embed(text);
    this.documents.set(nodeId, { text, embedding, metadata });
}

private cosineSimilarity(vecA:number[],vecB:number[]):number{
    //Vectors must have same lenght
    if (vecA.length !== vecB.length) {
    throw new Error("Vectors must have the same length");
    }
    let dotProduct=0;
    let normA=0;
    let normB=0

    for(let i=0 ;i<vecA.length;i++){
        const valA =vecA[i]!;
        const valB=vecB[i]!;
        dotProduct+=valA*valB;
        normA+=valA * valA;
        normB+=valB * valB;
    }
    if (normA === 0 || normB === 0) return 0;
    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

    async search(query:string,metadataFilter?:Record<string,unknown>,topK:number =5):Promise<VectorResult[]>{
        const queryEmbedding =await this.embed(query);
        const results : VectorResult[]=[];
        for(const [nodeId,doc] of this.documents.entries()){
            if(metadataFilter){
                let matches=true;
                for(const [ key ,value] of Object.entries(metadataFilter)){
                    if(Array.isArray(value)){
                        if(!value.includes(doc.metadata[key])){
                            matches=false;
                            break;
                        }
                    }else if (doc.metadata[key] !== value){
                        matches=false;
                        break;
                    }
                }
                if(!matches) continue;
            }
            const score=this.cosineSimilarity(queryEmbedding,doc.embedding);
            results.push({
                nodeId,text:doc.text,
                score,
                metadata:doc.metadata
            });
        }
        return results
        .sort((a,b) => b.score - a.score)
        .slice(0,topK);
    }

    getStats():{totalDocuments:number,modelName:string,isInitialized:boolean}{
        return {
            totalDocuments:this.documents.size,
            modelName:this.modelName,
            isInitialized:this.isInitialized
        };
    }

    clear():void{
        this.documents.clear();
    }
}