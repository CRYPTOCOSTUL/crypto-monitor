// useCheckLists() — история проверок и избранное с сохранением в localStorage.
import { useCallback, useState } from 'react';
import {
  loadHistory, loadFavorites, saveHistory, saveFavorites,
  upsertEntry, removeEntry, toggleEntry, hasEntry, refreshEntry,
} from '../lib/checkStorage.js';

export function useCheckLists() {
  const [history, setHistory] = useState(loadHistory);
  const [favs, setFavs] = useState(loadFavorites);

  const addHistory = useCallback((entry) => {
    setHistory((prev) => { const next = upsertEntry(prev, entry); saveHistory(next); return next; });
    setFavs((prev) => { const next = refreshEntry(prev, entry); saveFavorites(next); return next; });
  }, []);

  const removeHistory = useCallback((chain, address) => {
    setHistory((prev) => { const next = removeEntry(prev, chain, address); saveHistory(next); return next; });
  }, []);

  const clearHistory = useCallback(() => { setHistory([]); saveHistory([]); }, []);

  const toggleFav = useCallback((entry) => {
    setFavs((prev) => { const next = toggleEntry(prev, entry); saveFavorites(next); return next; });
  }, []);

  const removeFav = useCallback((chain, address) => {
    setFavs((prev) => { const next = removeEntry(prev, chain, address); saveFavorites(next); return next; });
  }, []);

  const isFav = useCallback((chain, address) => hasEntry(favs, chain, address), [favs]);

  return { history, favs, addHistory, removeHistory, clearHistory, toggleFav, removeFav, isFav };
}
