/**
 * Types and interfaces for Dance Scoring System
 */

export type UserRole = 'judge' | 'admin' | 'superadmin';

export interface User {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  password?: string;
  judgeIndex?: number; // 1 to 10
}

export interface Criterion {
  id: string;
  name: string;
  order: number;
  active: boolean;
}

export interface Modality {
  id: string;
  categoryId: string;
  name: string;
  order: number;
}

export interface Category {
  id: string;
  name: string;
  order: number;
  modalities: Modality[];
}

export interface Dancer {
  id: string;
  bibNumber: string; // Dorsal / Número de orden
  name: string; // Nombre del bailarín, pareja o grupo
  categoryId: string;
  modalityId: string;
  studioOrCountry?: string; // Academia, compañía o país
  didNotShow?: boolean; // Artista o Grupo no se presentó
}

export interface CriteriaScores {
  [criterionId: string]: number; // 5.00 to 10.00
}

export interface ScoreSubmission {
  id: string;
  dancerId: string;
  judgeId: string;
  judgeName: string;
  criteriaScores: CriteriaScores;
  penalty: number; // 0.3 to 3.0 (or 0 if none)
  penaltyReason?: string;
  totalCriteria: number;
  finalScore: number; // totalCriteria - penalty
  timestamp: string;
  confirmed: boolean;
  didNotShow?: boolean; // Artista o Grupo no se presentó (puntaje 0)
}

export interface PodiumVote {
  id: string;
  roundKey: string; // categoryId_modalityId
  judgeId: string;
  judgeName: string;
  approved: boolean; // true = Conforme, false = En desacuerdo / A debate
  notes?: string;
  timestamp: string;
}

export interface DebateMessage {
  id: string;
  roundKey: string; // categoryId_modalityId
  userId: string;
  userName: string;
  userRole: UserRole;
  message: string;
  timestamp: string;
}

export interface JudgeActivePresence {
  judgeId: string;
  judgeName: string;
  dancerId: string;
  dancerName: string;
  categoryId: string;
  modalityId: string;
  timestamp: string;
}

export interface AppDatabaseState {
  users: User[];
  categories: Category[];
  criteria: Criterion[];
  dancers: Dancer[];
  scores: ScoreSubmission[];
  podiumVotes: PodiumVote[];
  debateMessages: DebateMessage[];
  judgeActiveDancers?: Record<string, JudgeActivePresence>;
  version: number;
}

export interface DancerResult {
  dancer: Dancer;
  categoryName: string;
  modalityName: string;
  judgeCount: number;
  judgeScores: {
    judgeId: string;
    judgeName: string;
    criteriaTotal: number;
    penalty: number;
    penaltyReason?: string;
    netScore: number;
    didNotShow?: boolean;
  }[];
  totalAccumulated: number; // Sum of all judges criteria
  totalPenalties: number;   // Sum of deductions
  finalNetScore: number;    // Net total score
  rank: number;
  isPodium: boolean;        // 1st, 2nd, 3rd
  isRecognition: boolean;   // 4th to 10th
  didNotShow?: boolean;     // Artista o Grupo no se presentó
}

export const INITIAL_CRITERIA: Criterion[] = [
  { id: 'crit-1', name: 'Técnica y Ejecución', order: 1, active: true },
  { id: 'crit-2', name: 'Musicalidad y Ritmo', order: 2, active: true },
  { id: 'crit-3', name: 'Coreografía y Composición', order: 3, active: true },
  { id: 'crit-4', name: 'Expresión Escénica y Proyección', order: 4, active: true },
  { id: 'crit-5', name: 'Sincronización y Alineación', order: 5, active: true },
  { id: 'crit-6', name: 'Dificultad y Variedad de Pasos', order: 6, active: true },
  { id: 'crit-7', name: 'Creatividad y Originalidad', order: 7, active: true },
  { id: 'crit-8', name: 'Uso del Espacio Escénico', order: 8, active: true },
  { id: 'crit-9', name: 'Vestuario y Estética Visual', order: 9, active: true },
  { id: 'crit-10', name: 'Impacto General y Carisma', order: 10, active: true },
];

export const INITIAL_USERS: User[] = [
  { id: 'usr-admin', username: 'admin', name: 'Administrador de Torneo', role: 'admin', password: 'admin' },
  { id: 'usr-superadmin', username: 'superadmin', name: 'Super Administrador', role: 'superadmin', password: 'super' },
  { id: 'usr-juez-1', username: 'juez1', name: 'Juez 1 - Técnica', role: 'judge', judgeIndex: 1, password: 'juez1' },
  { id: 'usr-juez-2', username: 'juez2', name: 'Juez 2 - Musicalidad', role: 'judge', judgeIndex: 2, password: 'juez2' },
  { id: 'usr-juez-3', username: 'juez3', name: 'Juez 3 - Interpretación', role: 'judge', judgeIndex: 3, password: 'juez3' },
  { id: 'usr-juez-4', username: 'juez4', name: 'Juez 4 - Coreografía', role: 'judge', judgeIndex: 4, password: 'juez4' },
  { id: 'usr-juez-5', username: 'juez5', name: 'Juez 5 - Dificultad', role: 'judge', judgeIndex: 5, password: 'juez5' },
  { id: 'usr-juez-6', username: 'juez6', name: 'Juez 6 - Creatividad', role: 'judge', judgeIndex: 6, password: 'juez6' },
  { id: 'usr-juez-7', username: 'juez7', name: 'Juez 7 - Sincronismo', role: 'judge', judgeIndex: 7, password: 'juez7' },
  { id: 'usr-juez-8', username: 'juez8', name: 'Juez 8 - Puesta en Escena', role: 'judge', judgeIndex: 8, password: 'juez8' },
  { id: 'usr-juez-9', username: 'juez9', name: 'Juez 9 - Estilo', role: 'judge', judgeIndex: 9, password: 'juez9' },
  { id: 'usr-juez-10', username: 'juez10', name: 'Juez 10 - Expresión', role: 'judge', judgeIndex: 10, password: 'juez10' },
];

export const INITIAL_CATEGORIES: Category[] = [
  {
    id: 'cat-urbano',
    name: 'Danza Urbana / Hip Hop',
    order: 1,
    modalities: [
      { id: 'mod-urb-1', categoryId: 'cat-urbano', name: 'Solista Femenino', order: 1 },
      { id: 'mod-urb-2', categoryId: 'cat-urbano', name: 'Solista Masculino', order: 2 },
      { id: 'mod-urb-3', categoryId: 'cat-urbano', name: 'Dúo / Pareja', order: 3 },
      { id: 'mod-urb-4', categoryId: 'cat-urbano', name: 'Trío', order: 4 },
      { id: 'mod-urb-5', categoryId: 'cat-urbano', name: 'Grupo Pequeño (4 a 9)', order: 5 },
      { id: 'mod-urb-6', categoryId: 'cat-urbano', name: 'Mega Crew (10+)', order: 6 },
    ],
  },
  {
    id: 'cat-salsa',
    name: 'Salsa & Ritmos Latinos',
    order: 2,
    modalities: [
      { id: 'mod-sal-1', categoryId: 'cat-salsa', name: 'Solista Shines Femenino', order: 1 },
      { id: 'mod-sal-2', categoryId: 'cat-salsa', name: 'Solista Shines Masculino', order: 2 },
      { id: 'mod-sal-3', categoryId: 'cat-salsa', name: 'Pareja On1 / On2', order: 3 },
      { id: 'mod-sal-4', categoryId: 'cat-salsa', name: 'Pareja Cabaret', order: 4 },
      { id: 'mod-sal-5', categoryId: 'cat-salsa', name: 'Grupo Pequeño Salsa', order: 5 },
      { id: 'mod-sal-6', categoryId: 'cat-salsa', name: 'Rueda de Casino', order: 6 },
    ],
  },
  {
    id: 'cat-contemp',
    name: 'Danza Contemporánea / Moderna',
    order: 3,
    modalities: [
      { id: 'mod-con-1', categoryId: 'cat-contemp', name: 'Solista Contemporáneo', order: 1 },
      { id: 'mod-con-2', categoryId: 'cat-contemp', name: 'Dúo Contemporáneo', order: 2 },
      { id: 'mod-con-3', categoryId: 'cat-contemp', name: 'Trío Contemporáneo', order: 3 },
      { id: 'mod-con-4', categoryId: 'cat-contemp', name: 'Ensamble / Compañía', order: 4 },
    ],
  },
  {
    id: 'cat-ballet',
    name: 'Ballet Clásico & Neoclásico',
    order: 4,
    modalities: [
      { id: 'mod-bal-1', categoryId: 'cat-ballet', name: 'Variación Solista', order: 1 },
      { id: 'mod-bal-2', categoryId: 'cat-ballet', name: 'Pas de Deux', order: 2 },
      { id: 'mod-bal-3', categoryId: 'cat-ballet', name: 'Corps de Ballet', order: 3 },
    ],
  },
  {
    id: 'cat-jazz',
    name: 'Jazz Dance & Lyrical',
    order: 5,
    modalities: [
      { id: 'mod-jaz-1', categoryId: 'cat-jazz', name: 'Solista Jazz', order: 1 },
      { id: 'mod-jaz-2', categoryId: 'cat-jazz', name: 'Dúo / Pareja Jazz', order: 2 },
      { id: 'mod-jaz-3', categoryId: 'cat-jazz', name: 'Grupo Jazz', order: 3 },
    ],
  },
  {
    id: 'cat-folclore',
    name: 'Folclore & Tradicional',
    order: 6,
    modalities: [
      { id: 'mod-fol-1', categoryId: 'cat-folclore', name: 'Solista Tradicional', order: 1 },
      { id: 'mod-fol-2', categoryId: 'cat-folclore', name: 'Pareja Folclórica', order: 2 },
      { id: 'mod-fol-3', categoryId: 'cat-folclore', name: 'Cuadro Folclórico', order: 3 },
    ],
  },
];

export const INITIAL_DANCERS: Dancer[] = [
  { id: 'dan-1', bibNumber: '101', name: 'Camila Restrepo', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Urban Flow Academy' },
  { id: 'dan-2', bibNumber: '102', name: 'Valentina Mendoza', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Step Up Studio' },
  { id: 'dan-3', bibNumber: '103', name: 'Lucía Fernández', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Elite Dance Company' },
  { id: 'dan-4', bibNumber: '104', name: 'Sofía Martínez', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Groove Nation' },
  { id: 'dan-5', bibNumber: '105', name: 'Isabella Gómez', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Beat Breakers' },
  { id: 'dan-6', bibNumber: '106', name: 'Mariana Duarte', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Kinetics Dance' },
  { id: 'dan-7', bibNumber: '107', name: 'Gabriela Silva', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Rhythm Lab' },
  { id: 'dan-8', bibNumber: '108', name: 'Natalia Torres', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Street Royalty' },
  { id: 'dan-9', bibNumber: '109', name: 'Daniela Ospina', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Vibe Dance Studio' },
  { id: 'dan-10', bibNumber: '110', name: 'Carolina Vega', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Movimiento Urbano' },
  { id: 'dan-11', bibNumber: '111', name: 'Andrea Ramírez', categoryId: 'cat-urbano', modalityId: 'mod-urb-1', studioOrCountry: 'Nova Crew' },
  { id: 'dan-12', bibNumber: '201', name: 'Carlos & Elena', categoryId: 'cat-salsa', modalityId: 'mod-sal-3', studioOrCountry: 'Sabor Latino' },
  { id: 'dan-13', bibNumber: '202', name: 'Mateo & Juliana', categoryId: 'cat-salsa', modalityId: 'mod-sal-3', studioOrCountry: 'Cali Rumba Dance' },
  { id: 'dan-14', bibNumber: '203', name: 'Andrés & Paulina', categoryId: 'cat-salsa', modalityId: 'mod-sal-3', studioOrCountry: 'Azúcar Compañía' },
];
