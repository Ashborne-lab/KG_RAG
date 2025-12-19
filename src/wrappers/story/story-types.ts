// sppecific nodes for story types

export type StoryNodeLabel = 
| 'character' 
| 'event' 
| 'location' 
| 'arc' ;

export type StoryEdgeLabel = 
| 'participates_in'
| 'causes'
| 'occurs_at'
| 'happen_before'
| 'happen_after';

export interface CharacterProps{
    name:string,
    age?:number,
    role?:'protagonist' | 'antagonist' | 'supporing',
    description?: string
};

export interface EventProps{
    name:string,
    description?:string,
    timestamp?: string,
    importance?:'major' | 'minor'
};

export interface LocationProps{
    name:string,
    description?: string,
    type?: 'indoor' | 'outdoor' | 'magical' | 'mundane';
};

export interface ArcProps{
    name:string,
    description?: string,
    phase?: 'string'

};
