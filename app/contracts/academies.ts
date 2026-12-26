/**
 * Where each academy finds its holidays and its public holidays, under the names
 * that the two official sources give it. The Moselle has two public holidays
 * that the rest of its academy does not have.
 */
export const ACADEMIES = {
  'aix-marseille': ['Aix-Marseille', 'metropole'],
  'amiens': ['Amiens', 'metropole'],
  'besancon': ['Besançon', 'metropole'],
  'bordeaux': ['Bordeaux', 'metropole'],
  'clermont-ferrand': ['Clermont-Ferrand', 'metropole'],
  'corse': ['Corse', 'metropole'],
  'creteil': ['Créteil', 'metropole'],
  'dijon': ['Dijon', 'metropole'],
  'grenoble': ['Grenoble', 'metropole'],
  'guadeloupe': ['Guadeloupe', 'guadeloupe'],
  'guyane': ['Guyane', 'guyane'],
  'lille': ['Lille', 'metropole'],
  'limoges': ['Limoges', 'metropole'],
  'lyon': ['Lyon', 'metropole'],
  'martinique': ['Martinique', 'martinique'],
  'mayotte': ['Mayotte', 'mayotte'],
  'montpellier': ['Montpellier', 'metropole'],
  'nancy-metz': ['Nancy-Metz', 'metropole'],
  'nancy-metz-moselle': ['Nancy-Metz', 'alsace-moselle'],
  'nantes': ['Nantes', 'metropole'],
  'nice': ['Nice', 'metropole'],
  'normandie': ['Normandie', 'metropole'],
  'orleans-tours': ['Orléans-Tours', 'metropole'],
  'paris': ['Paris', 'metropole'],
  'poitiers': ['Poitiers', 'metropole'],
  'polynesie': ['Polynésie', 'polynesie-francaise'],
  'reims': ['Reims', 'metropole'],
  'rennes': ['Rennes', 'metropole'],
  'reunion': ['Réunion', 'la-reunion'],
  'saint-pierre-et-miquelon': ['Saint Pierre et Miquelon', 'saint-pierre-et-miquelon'],
  'strasbourg': ['Strasbourg', 'alsace-moselle'],
  'toulouse': ['Toulouse', 'metropole'],
  'versailles': ['Versailles', 'metropole'],
} as const

export type Academy = keyof typeof ACADEMIES
