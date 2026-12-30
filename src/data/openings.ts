import type { BoardPalette, Opening } from '../types';

export const BOARD_PALETTES: Record<BoardPalette, { label: string; light: string; dark: string }> = {
  blue: { label: 'Blue', light: '#e8ecf4', dark: '#7c90b5' },
  green: { label: 'Green', light: '#ecedda', dark: '#739552' },
  brown: { label: 'Brown', light: '#f0d9b5', dark: '#b58863' },
};

export const STARTER_OPENINGS: Opening[] = [
  {
    id: 'caro',
    name: 'Caro-Kann',
    side: 'b',
    lines: [
      { name: 'Advance, 4.Nf3', weight: 20, moves: 'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3 Nd7 O-O Ne7' },
      { name: 'Advance, 4.h4', weight: 7, moves: 'e4 c6 d4 d5 e5 Bf5 h4 h5 Bd3 Bxd3 Qxd3 e6 Bg5 Qb6' },
      { name: 'Advance, 4.Nc3', weight: 7, moves: 'e4 c6 d4 d5 e5 Bf5 Nc3 e6 g4 Bg6 Nge2 c5 h4 h5 Nf4 Bh7' },
      { name: 'Exchange', weight: 18, moves: 'e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6 c3 Nf6 Bf4 Bg4 Qb3 Qd7 Nd2 e6' },
      { name: 'Panov Attack', weight: 9, moves: 'e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 e6 Nf3 Be7 cxd5 Nxd5 Bd3 Nc6' },
      { name: 'Classical', weight: 18, moves: 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3 e6' },
      { name: 'Classical via 3.Nd2', weight: 6, moves: 'e4 c6 d4 d5 Nd2 dxe4 Nxe4 Bf5' },
      { name: 'Fantasy', weight: 7, moves: 'e4 c6 d4 d5 f3 e6 Nc3 Bb4 Bf4 Ne7' },
      { name: 'Two Knights', weight: 8, moves: 'e4 c6 Nc3 d5 Nf3 Bg4 h3 Bxf3 Qxf3 e6 d4 Nf6' },
      { name: '2.c4', weight: 4, moves: 'e4 c6 c4 d5 exd5 cxd5 cxd5 Nf6 Nc3 Nxd5' },
      { name: '2.d3', weight: 3, moves: 'e4 c6 d3 d5 Nd2 e5 Ngf3 Bd6 g3 Nf6' },
    ],
  },
  {
    id: 'london',
    name: 'London System',
    side: 'w',
    lines: [
      { name: '...d5 and ...e6', weight: 18, moves: 'd4 d5 Bf4 Nf6 e3 e6 Nf3 Bd6 Bg3 O-O Bd3 c5 c3 Nc6 Nbd2' },
      { name: '...d5 and ...c5', weight: 14, moves: 'd4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6 Bg3 O-O Bd3' },
      {
        name: '...Qb6 hits b2',
        weight: 8,
        moves: 'd4 d5 Bf4 c5 e3 Nc6 c3 Qb6 Qb3 c4 Qc2 Bf5 Qc1',
        note: '7.Qc1 safely sidesteps the ...Qxb2 trap that catches 7.Qxf5 Qxb2.',
      },
      { name: '...Bf5 after ...Nf6', weight: 8, moves: 'd4 d5 Bf4 Nf6 e3 Bf5 c4 e6 Nc3 c6 Qb3 Qb6 c5 Qxb3 axb3' },
      { name: '2...Bf5', weight: 5, moves: 'd4 d5 Bf4 Bf5 e3 e6 c4 c6 Nc3 Nd7 Qb3' },
      { name: 'King’s Indian setup', weight: 16, moves: 'd4 Nf6 Bf4 g6 Nf3 Bg7 e3 d6 h3 O-O Be2 c5 c3' },
      { name: '...e6 and ...c5', weight: 10, moves: 'd4 Nf6 Bf4 e6 e3 c5 c3 Qb6 Qb3 Nc6 Nf3' },
      { name: '1...d6', weight: 7, moves: 'd4 d6 Bf4 Nf6 e3 g6 h3 Bg7 Nf3 O-O Be2' },
      { name: '1...c5', weight: 6, moves: 'd4 c5 e3 cxd4 exd4 d5 Bf4 Nc6 c3' },
    ],
  },
  {
    id: 'italian',
    name: 'Italian Game',
    side: 'w',
    lines: [
      { name: '3...Bc5', weight: 20, moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1' },
      { name: '3...Nf6', weight: 18, moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O O-O Re1 d6 c3' },
      { name: '3...Be7', weight: 6, moves: 'e4 e5 Nf3 Nc6 Bc4 Be7 d4 d6 Nc3 Nf6 h3' },
      { name: 'Petrov, 2...Nf6', weight: 9, moves: 'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3' },
      { name: 'Philidor, 2...d6', weight: 9, moves: 'e4 e5 Nf3 d6 d4 exd4 Nxd4 Nf6 Nc3 Be7' },
    ],
  },
  {
    id: 'scandi',
    name: 'Scandinavian',
    side: 'b',
    lines: [
      { name: 'Main line', weight: 20, moves: 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5' },
      { name: '4.Bc4', weight: 8, moves: 'e4 d5 exd5 Qxd5 Nc3 Qa5 Bc4 Nf6 d3 c6' },
      { name: '3.Nf3', weight: 10, moves: 'e4 d5 exd5 Qxd5 Nf3 Nf6 d4 Bg4 Be2 e6' },
      { name: '2.e5', weight: 7, moves: 'e4 d5 e5 Bf5 d4 e6 Nf3 c5' },
      { name: '2.Nc3', weight: 6, moves: 'e4 d5 Nc3 dxe4 Nxe4 Nd7' },
    ],
  },
  {
    id: 'qgd',
    name: 'Queen’s Gambit Declined',
    side: 'b',
    lines: [
      { name: 'Exchange', weight: 12, moves: 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 e3 Be7 Bd3 Nbd7' },
      { name: '4.Bg5', weight: 14, moves: 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6' },
      { name: '3.Nf3', weight: 14, moves: 'd4 d5 c4 e6 Nf3 Nf6 Nc3 Be7 Bf4 O-O e3 c5' },
      { name: 'Catalan', weight: 8, moves: 'd4 d5 c4 e6 Nf3 Nf6 g3 Be7 Bg2 O-O O-O dxc4' },
      { name: '3.cxd5', weight: 5, moves: 'd4 d5 c4 e6 cxd5 exd5 Nc3 c6' },
    ],
  },
];
