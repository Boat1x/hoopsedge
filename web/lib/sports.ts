/** Shared by React navigation and the script-driven UFC workspace. */
export const SPORTS = [
  {id:'NBA',label:'Basketball',href:'/'},
  {id:'NHL',label:'Hockey',href:'/nhl'},
  {id:'NFL',label:'Football',href:'/nfl'},
  {id:'UFC',label:'MMA',href:'/ufc'},
] as const;
export type Sport = typeof SPORTS[number]['id'];
