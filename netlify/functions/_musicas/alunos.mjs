// Lista oficial dos alunos que escolhem música (conforme a lista de paraninfos enviada).
// Para incluir/corrigir alguém, edite aqui e faça um novo deploy. Os ids (a01…) não devem mudar.
export const ALUNOS = [
  'Alesson Ruan Nunes do Nascimento', 'Anne Caroline Correa Gonçalves', 'Bianca Letícia Sousa de Oliveira Martins',
  'Carla Beatriz da Silva Pereira', 'Cristhian Cleber Pinto Portela', 'Cristian Yago da Costa da Trindade',
  'Enzo Lucas Lira do Rosario', 'Flavia Fabiane Chaves Maia', 'Gabriel Ferreira Barroso', 'Joan Brasil dos Santos',
  'Kamylle Rafaelly Duarte Vinagre', 'Karen Marcelle de Almeida Dias', 'Kassiane Beatriz Conceicao Moura',
  'Keily Belen Torres Zambrano', 'Kimberlly Vitoria Lopes dos Santos', 'Lara Gabrielle Lisboa Silva',
  'Marcos Jose de Souza de Oliveira', 'Marcus Yan da Silva Miranda', 'Moises dos Santos Pereira Junior',
  'Neuliane Moraes Rodrigues', 'Pamela Costa Miranda dos Santos', 'Rayssa Victória Areias Moraes',
  'Renan Jordan de Albuquerque Teixeira', 'Rodrigo Otávio Costa da Conceição Júnior', 'Samuel Robertt da Costa Leal',
  'Sarah de Araujo Rodrigues de Oliveira', 'Victor Rafael Goncalves Santana', 'Wesley Eduardo Carvalho da Silva',
].map((name, i) => ({ id: 'a' + String(i + 1).padStart(2, '0'), name }));
