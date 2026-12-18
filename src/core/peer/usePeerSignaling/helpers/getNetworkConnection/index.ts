export const getNetworkConnection = (): EventTarget | null => {
  if (!('connection' in navigator)) return null;
  const { connection } = navigator;
  return connection instanceof EventTarget ? connection : null;
};
