import { readFileSync } from "fs";

export interface BC5CDREntity{
    id:string,
    type:'Chemical' | 'Disease',
    text:string,
    meshId?:string,
    offset:{start:number,end:number}
};

export interface BC5CDRRelation{
    chemicalId:string,
    diseaseId:string,
    chemicalText:string,
    diseaseText:string,
    type:'CID'        // chemicl induced disease
}

export interface BC5CDRDocument{
    pmid:string,
    title:string,
    abstract:string,
    entities:BC5CDREntity[],
    relations:BC5CDRRelation[]
}

export class BC5CDRParser{
    static parseFile(filePath:string):BC5CDRDocument[]{
        const content=readFileSync(filePath,'utf-8');
        const documents: BC5CDRDocument[]=[];
        const blocks =content.split('\n\n').filter(b=>b.trim());
        for(const block of blocks){
            const lines = block.split('\n');
            if(lines.length < 2)continue;
            const doc = this.parseDocument(lines);
            if(doc){
                documents.push(doc);
            }
        }
        return documents;
    }

    private static parseDocument(lines:string[]):BC5CDRDocument |null{
        let pmid ='';
        let title='';
        let abstract='';
        const entities:BC5CDREntity[]=[];
        const relations:BC5CDRRelation[]=[];

        for (const line of lines){
            if(!line.trim()) continue;

            if(line.includes('|t|')){
                const parts = line.split('|t|');
                pmid=(parts[0] || '').trim();
                title=(parts[1]||'').trim();
            }
             else if (line.includes('|a|')) {
            const parts = line.split('|a|');
            abstract = parts[1]!.trim();
      }

            else if(line.includes('\t')){
                const parts=line.split('\t');

                if(parts.length >= 5 && parts[1] !== 'CID'){
                    const entity:BC5CDREntity={
                        id:`${pmid}_${parts[1]}_${parts[2]}`,
                        type:parts[4] as 'Chemical' | 'Disease',
                        text:parts[3]!,
                        offset:{
                            start:parseInt(parts[1]!),
                            end:parseInt(parts[2]!)
                        }
                    };

                    if(parts[5]){
                        entity.meshId=parts[5];
                    }

                    entities.push(entity);
                }

                else if(parts[1] === 'CID' && parts.length >= 4){
                    const chemicalMeshId=parts[2];
                    const diseaseMeshId=parts[3];

                    const chemical=entities.find(e=>e.meshId ===
                        chemicalMeshId
                    );
                    const disease=entities.find(e=>e.meshId ===diseaseMeshId);

                    if(chemical && disease){
                        relations.push({
                            chemicalId:chemical.id,
                            diseaseId:disease.id,
                            chemicalText:chemical.text,
                            diseaseText:disease.text,
                            type:'CID'
                        });
                    }
                }
            }
        }
        if(!pmid) return null;
        return{
            pmid,title,abstract,entities,relations
        };
    }

    static documentToText(doc:BC5CDRDocument):string{
        return `${doc.title} ${doc.abstract}`;
    }

static getGoldStandard(doc: BC5CDRDocument): {
    entities: Set<string>;
    relations: Set<string>;
} {
    const entities = new Set<string>();
    const relations = new Set<string>();
    
    
    for (const entity of doc.entities) {
        entities.add(`${entity.type}:${entity.text.toLowerCase()}`);
    }
    
    // Collect relations
    for (const rel of doc.relations) {
        const key = `${rel.chemicalText.toLowerCase()}|induces|${rel.diseaseText.toLowerCase()}`;
        relations.add(key);
    }
    
    return { entities, relations };
}

}

