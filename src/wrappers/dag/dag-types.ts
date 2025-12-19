export type DAGNodeLabel=
    | 'Task'
    | 'DataAsset'
    | 'Condition'
    | 'Schedule'

export type EdgeLabel=
    | 'depends_on'
    | 'produces'
    | 'consumes'
    | 'triggers'
    | 'Scheduled_by';

export interface TaskProps{
    name:string,
    description?:string,
    executor?:string,
    command?:string,
    retries?:number,
    timeout?:number,
    status?:'pending' | 'running' | 'success' | 'failed'
};

export interface DataAssetProps {
  name: string;               
  type?: string;              
  path?: string;             
  size?: number;             
  schema?: Record<string, string>; 
}

export interface ConditionProps{
    name:string,
    expression?:string,
    type?:'threshold' | 'exists' | 'custom'
};

export interface ScheduleProps {
  name: string;               
  cron?: string;              
  interval?: string;         
  enabled?: boolean;
}