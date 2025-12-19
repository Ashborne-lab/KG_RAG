//medical specific Node types

export type MedicalNodeLabel =  
| 'Gene'
| 'Protein'
| 'Disease'
| 'Drug'
| 'Pathway'
| 'Organ';

export type MedicalEdgeLabel =
| 'encodes'
| 'interacts_with'
| 'causes'
| 'treats'
| 'targets'
| 'associated_with'
| 'regulates'
| 'affects';

//.. Gene Properties

export interface GeneProps{
    name:string,
    fullName?:string,
    chromosome?:string,
    sequence?:string,
    function?:string
};

//..protein propertiex

export interface ProteinProps{
    name:string,
    function?:string,
    location?:string,
    molecularWeight?:number
};

//..disease properties

export interface DiseaseProps{
    name:string,
    type?:string,
    symptoms?:string[],
    prevalence:string
};

// Drug proerties

export interface DrugProps{
    name:string,
    type?:string,
    diseases?:string[],
    dosage:string,
    sideEffects?:string[],
    fdaApproved?:boolean
};

export interface PathwayProps{
    name:string,
   description?:string,
   components?:string

};

export interface OrganProps{
    name:string,
    system?:string,
    tissues?:string[]   
};