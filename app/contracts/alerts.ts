export const ALERT_KINDS = ['evacuate', 'shelter', 'intrusion', 'drill', 'over', 'custom'] as const
export type AlertKind = (typeof ALERT_KINDS)[number]

export const ALERT_COLORS = ['red', 'blue', 'black', 'purple', 'green'] as const
export type AlertColor = (typeof ALERT_COLORS)[number]

/**
 * The icons that the displays can draw. The last one only says that an alert is
 * over.
 */
export const ALERT_ICONS = [
  'person-simple-run',
  'door-open',
  'house',
  'shield-check',
  'lock',
  'warning',
  'fire',
  'cloud-warning',
  'hand-palm',
  'megaphone',
  'check-circle',
] as const
export type AlertIcon = (typeof ALERT_ICONS)[number]

export interface AlertTexts {
  name: string
  heading: string
  text: string | null
  icon: AlertIcon
  color: AlertColor
  minutes: number | null
}

/**
 * First texts of a school. They have no display: nobody can start an alert before
 * the management has read and saved them.
 */
export const FIRST_ALERTS: (AlertTexts & { kind: AlertKind })[] = [
  {
    kind: 'evacuate',
    name: 'Évacuer',
    heading: 'Évacuez par la sortie la plus proche',
    text: null,
    icon: 'person-simple-run',
    color: 'red',
    minutes: null,
  },
  {
    kind: 'shelter',
    name: 'Se mettre à l’abri',
    heading: 'Mettez-vous à l’abri',
    text: 'Rentrez, puis fermez portes et fenêtres.',
    icon: 'house',
    color: 'blue',
    minutes: null,
  },
  {
    kind: 'intrusion',
    name: 'Intrusion',
    heading: 'Alerte intrusion',
    text: 'Appliquez la consigne de sûreté de l’établissement.',
    icon: 'warning',
    color: 'black',
    minutes: null,
  },
  {
    kind: 'drill',
    name: 'Exercice',
    heading: 'Évacuez par la sortie la plus proche',
    text: null,
    icon: 'person-simple-run',
    color: 'red',
    minutes: null,
  },
  {
    kind: 'over',
    name: 'Fin de l’alerte',
    heading: 'Fin de l’alerte',
    text: 'Suivez les adultes de l’établissement.',
    icon: 'check-circle',
    color: 'green',
    minutes: 5,
  },
]
