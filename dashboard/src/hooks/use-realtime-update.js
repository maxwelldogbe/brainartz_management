import { useEffect, useRef } from 'react';

export function useRealtimeUpdate(onUpdate, resources) {
  const callbackRef = useRef(onUpdate);
  callbackRef.current = onUpdate;
  const resourceKey = resources?.join(',') || '';

  useEffect(() => {
    const acceptedResources = resourceKey ? new Set(resourceKey.split(',')) : null;
    const handleUpdate = (event) => {
      const update = event.detail;
      if (!acceptedResources || acceptedResources.has(update?.resource)) {
        callbackRef.current?.(update);
      }
    };

    window.addEventListener('system:update', handleUpdate);
    return () => window.removeEventListener('system:update', handleUpdate);
  }, [resourceKey]);
}
