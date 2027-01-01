/**
 * The lines under the name of the school, on everything that it prints
 */
export const linesOf = (text: string | null) =>
  text ? text.split('\n').map((line) => line.trim()) : []
