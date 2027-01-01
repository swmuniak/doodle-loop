import type { AvatarId } from './types.js';

export interface AvatarDefinition {
  id: AvatarId;
  name: string;
  role: string;
  primary: string;
  accent: string;
  bg: string;
}

export const AVATARS: AvatarDefinition[] = [
  { id: 'nib', name: 'Pip the Nib', role: 'Fountain Pen', primary: '#17283A', accent: '#F4C75B', bg: '#E6EEF8' },
  { id: 'crayon', name: 'Rusty Crayon', role: 'Wax Crayon', primary: '#D64C40', accent: '#F4C75B', bg: '#FCEAE8' },
  { id: 'brushy', name: 'Moss Brush', role: 'Paint Brush', primary: '#2E7D46', accent: '#F4C75B', bg: '#E7F5EC' },
  { id: 'marker', name: 'Zippy Marker', role: 'Chisel Marker', primary: '#3668B8', accent: '#38BDF8', bg: '#E6EFFD' },
  { id: 'chalky', name: 'Sunny Chalk', role: 'Sidewalk Chalk', primary: '#C68642', accent: '#FDE047', bg: '#FDF4DC' },
  { id: 'inky', name: 'Blob Inky', role: 'Ink Bottle', primary: '#5B21B6', accent: '#C084FC', bg: '#F2ECFD' },
  { id: 'rubby', name: 'Bounce Eraser', role: 'Pink Eraser', primary: '#BE185D', accent: '#F9A8D4', bg: '#FDEAF2' },
  { id: 'ruler', name: 'Ziggy Ruler', role: 'Wooden Ruler', primary: '#0F766E', accent: '#F4C75B', bg: '#E4F5F3' },
];

export const AVATAR_MAP: Record<AvatarId, AvatarDefinition> = Object.fromEntries(
  AVATARS.map((a) => [a.id, a])
) as Record<AvatarId, AvatarDefinition>;
