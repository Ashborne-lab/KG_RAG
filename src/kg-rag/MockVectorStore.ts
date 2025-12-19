import type { NodeId} from "../types.js";

export interface vectorResult{
    nodeId:NodeId,
    text:string,
    score:number,
    metadata:Record<string,unknown>
};

export class MockVectorStore{

    private documents:Map<NodeId,vectorResult>;

    constructor(){
        this.documents=new Map();
    }

            addDocument(nodeId:NodeId,text:string, metadata: Record<string,unknown> ={}){
                this.documents.set(nodeId,{
                    nodeId,
                    text,
                    score:1.0,
                    metadata
                });
            }

    search(query:string,metadataFilter?:Record<string,unknown>,topK:number=5): vectorResult[]{
        const results:vectorResult[]=[];

        for(const doc of this.documents.values()){
            if(metadataFilter){
                let matches=true;
                for(const[key,value] of Object.entries(metadataFilter)){
                    if(Array.isArray(value)){
                        if(!value.includes(doc.metadata[key])){
                            matches=false;
                            break;
                        }
                    }else if(doc.metadata[key]!== value){
                        matches =false;
                        break;
                    }
                }
                if(!matches)continue;
            }
            const queryWords =query.toLowerCase().split(/\s+/);
            const textLower =doc.text.toLowerCase();

            let matchCount =0;
            for (const word of queryWords){
                if(textLower.includes(word))matchCount++;
            }

            const score = matchCount /queryWords.length;

            if(score >0){
                results.push({...doc,score});

            }
        }
        return results.sort((a,b) =>b.score -a.score).slice(0,topK);

        
    }
}