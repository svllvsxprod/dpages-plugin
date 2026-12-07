export const settlementGroups = [
  ['shared', 'Общие проекты', 'half'],
  ['shared_pending', 'Общие — неподтверждённые', 'half'],
  ['dima', 'Проекты Димы', 'dima'],
  ['dima_pending', 'Проекты Димы — неподтверждённые', 'dima'],
  ['maxim', 'Проекты Максима', 'maxim'],
  ['maxim_pending', 'Проекты Максима — неподтверждённые', 'maxim'],
  ['shared_archive', 'Общий архив', 'half'],
  ['dima_archive', 'Архив Димы', 'dima'],
  ['maxim_archive', 'Архив Максима', 'maxim']
];

export function defaultSplitMode(group) {
  return settlementGroups.find(([id]) => id === group)?.[2];
}

export function isArchiveGroup(group) {
  return group === 'shared_archive' || group === 'dima_archive' || group === 'maxim_archive';
}
