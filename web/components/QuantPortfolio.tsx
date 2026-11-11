'use client';
import {createContext,useContext,useState,type Dispatch,type SetStateAction}from 'react';
import type {Candidate}from '@/lib/quant/types';
type Position={candidate:Candidate;stake:number};
const Context=createContext<{positions:Position[];setPositions:Dispatch<SetStateAction<Position[]>>}|null>(null);
export function QuantPortfolioProvider({children}:{children:React.ReactNode}){const [positions,setPositions]=useState<Position[]>([]);return <Context.Provider value={{positions,setPositions}}>{children}</Context.Provider>;}
export function useQuantPortfolio(){const value=useContext(Context);if(!value)throw Error('Quant portfolio provider required');return value;}
