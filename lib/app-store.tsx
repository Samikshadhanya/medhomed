'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { addDoc, collection, doc, getDocs, query, updateDoc, where } from 'firebase/firestore';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import { createDemoHouseholdState, initialState, medicineImage } from '@/lib/initial-data';
import type { AppState, AppUser, Caregiver, FamilyMember, Household, Medicine, MedicineInput, MemberInput, ReminderInput, ReminderLog } from '@/lib/types';
import { auth, db, googleProvider } from '@/lib/firebase';
import { daysUntil } from '@/lib/date-utils';
import { createHousehold, fetchUserProfile, setActiveHousehold } from '@/services/householdService';
import { createMedicine, deleteMedicine as deleteMedicineRequest, fetchMedicines, updateMedicine as updateMedicineRequest } from '@/services/medicineService';
import { createReminder, deleteReminder as deleteReminderRequest, fetchReminders, updateReminder as updateReminderRequest } from '@/services/reminderService';
import { createCaregiver, deleteCaregiver as deleteCaregiverRequest, fetchCaregivers } from '@/services/caregiverService';

export type { AppState, AppUser, Caregiver, FamilyMember, Medicine, MedicineInput, MemberInput, ReminderInput, ReminderLog };

type AppStore = AppState & {
  loading: boolean;
  error: string | null;
  signIn: (provider: AppUser['authProvider'], email?: string, name?: string, age?: string, role?: string, password?: string, createAccount?: boolean) => Promise<void>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  refreshHouseholdData: () => Promise<void>;
  addMedicine: (medicine: MedicineInput) => Promise<void>;
  updateMedicine: (id: string, medicine: Partial<MedicineInput>) => Promise<void>;
  deleteMedicine: (id: string) => Promise<void>;
  addMember: (member: MemberInput) => Promise<void>;
  updateMember: (id: string, member: Partial<MemberInput>) => Promise<void>;
  addReminder: (reminder: ReminderInput) => Promise<void>;
  deleteReminder: (id: string) => Promise<void>;
  markDose: (id: string, status: ReminderLog['status']) => Promise<void>;
  addCaregiver: (caregiver: Omit<Caregiver, 'id' | 'status'>) => Promise<void>;
  removeCaregiver: (id: string) => Promise<void>;
  getMember: (id: string) => FamilyMember | undefined;
  switchHousehold: (household: string) => Promise<void>;
  addHousehold: (household: string) => Promise<void>;
  lowStockMedicines: Medicine[];
  expiringMedicines: Medicine[];
  duplicateMedicines: Medicine[];
  purchaseList: Medicine[];
  todayReminders: ReminderLog[];
  calendarUrlForMedicine: (medicine: Medicine) => string;
};

const AppContext = createContext<AppStore | null>(null);

const localProviders = new Set<AppUser['authProvider']>(['guest']);
const demoStorageKey = 'medhome.demoState';

const newLocalId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const readStoredDemoState = () => {
  if (typeof window === 'undefined') return null;

  try {
    const value = window.localStorage.getItem(demoStorageKey);
    return value ? (JSON.parse(value) as AppState) : null;
  } catch {
    return null;
  }
};

const clearStoredDemoState = () => {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(demoStorageKey);
  }
};

const withTimeout = async <T,>(promise: Promise<T>, timeoutMs: number, message: string) =>
  Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      window.setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]);

const userFromProfile = (
  profile: Awaited<ReturnType<typeof fetchUserProfile>>['profile'],
  household: Household | null,
  households: Household[] = [],
): AppUser => ({
  uid: profile.uid,
  name: profile.name || profile.email.split('@')[0] || 'User',
  email: profile.email,
  photoURL: profile.photoURL,
  role: profile.role || 'Host',
  authProvider: profile.authProvider || 'google',
  household: household?.name || 'My Family',
  householdId: household?.id || profile.activeHouseholdId || profile.householdIds[0],
  households: households.length ? households.map((item) => item.name) : household ? [household.name] : [],
  householdIds: households.length ? households.map((item) => item.id) : profile.householdIds,
  calendarConnected: profile.calendarConnected,
});

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AppState>(() => readStoredDemoState() ?? initialState);
  const [loading, setLoading] = useState(() => !readStoredDemoState());
  const [error, setError] = useState<string | null>(null);

  const loadHouseholdData = useCallback(async (householdId?: string) => {
    if (!householdId || !auth.currentUser) return;

    const [medicineResult, reminderResult, caregiverResult] = await Promise.all([
      fetchMedicines(householdId),
      fetchReminders({ householdId }),
      fetchCaregivers(householdId),
    ]);

    setState((current) => ({
      ...current,
      medicines: medicineResult.medicines,
      reminderLogs: reminderResult.reminders,
      caregivers: caregiverResult.caregivers,
    }));
  }, []);

  const loadAuthenticatedUser = useCallback(async (expectedUid = auth.currentUser?.uid) => {
    if (!expectedUid) return;

    const bundle = await fetchUserProfile();

    if (auth.currentUser?.uid !== expectedUid) return;

    const appUser = userFromProfile(bundle.profile, bundle.household, bundle.households);

    setState((current) => ({
      ...current,
      user: appUser,
      members: bundle.familyMembers,
    }));

    await loadHouseholdData(appUser.householdId);
  }, [loadHouseholdData]);

  useEffect(() => {
    let settled = false;

    function handleSignedOut() {
      const storedDemoState = readStoredDemoState();
      setState(storedDemoState ?? initialState);
      setLoading(false);
    }

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      settled = true;
      setError(null);

      if (!firebaseUser) {
        handleSignedOut();
        return;
      }

      try {
        setLoading(true);
        await withTimeout(loadAuthenticatedUser(), 8000, 'Profile load timed out.');
      } catch (loadError) {
        const message = loadError instanceof Error ? loadError.message : 'Failed to load your MedHome data.';
        setError(message);
        handleSignedOut();
      } finally {
        setLoading(false);
      }
    });

    const timeout = window.setTimeout(() => {
      if (!settled) {
        handleSignedOut();
      }
    }, 3000);

    return () => {
      window.clearTimeout(timeout);
      unsubscribe();
    };
  }, [loadAuthenticatedUser]);

  const refreshHouseholdData = useCallback(async () => {
    if (!state.user.householdId || localProviders.has(state.user.authProvider)) return;
    setError(null);

    try {
      await loadHouseholdData(state.user.householdId);
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : 'Failed to refresh household data.');
    }
  }, [loadHouseholdData, state.user.authProvider, state.user.householdId]);

  useEffect(() => {
    if (!state.user.uid || !localProviders.has(state.user.authProvider)) return;
    window.localStorage.setItem(demoStorageKey, JSON.stringify(state));
  }, [state]);

  const value = useMemo<AppStore>(() => {
    const lowStockMedicines = state.medicines.filter((medicine) => medicine.quantity <= medicine.lowStockAt);
    const expiringMedicines = state.medicines.filter((medicine) => daysUntil(medicine.expiryDate) <= 30);
    const duplicateMedicines = state.medicines.filter((medicine, index, all) =>
      all.findIndex((item) => item.name.toLowerCase() === medicine.name.toLowerCase()) !== index,
    );

    const calendarUrlForMedicine = (medicine: Medicine) => {
      const member = state.members.find((item) => item.id === medicine.assignedToId);
      const title = encodeURIComponent(`Take ${medicine.name}`);
      const details = encodeURIComponent(`${medicine.dosage}, ${medicine.mealInstruction}. For ${member?.name ?? 'family member'}.`);
      const firstTime = medicine.reminderTimes[0] || '09:00';
      const [hours, minutes] = firstTime.split(':').map(Number);
      const start = new Date();
      start.setHours(hours || 9, minutes || 0, 0, 0);
      const end = new Date(start.getTime() + 15 * 60 * 1000);
      const formatDate = (date: Date) => date.toISOString().replace(/[-:]|\.\d{3}/g, '');

      return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&details=${details}&dates=${formatDate(start)}/${formatDate(end)}`;
    };

    const householdId = state.user.householdId;
    const isLocalSession = !auth.currentUser || localProviders.has(state.user.authProvider);

    return {
      ...state,
      loading,
      error,
      lowStockMedicines,
      expiringMedicines,
      duplicateMedicines,
      purchaseList: lowStockMedicines,
      todayReminders: state.reminderLogs,
      calendarUrlForMedicine,
      refreshHouseholdData,
      signIn: async (provider, email, name, age, role, password, createAccount) => {
        setError(null);

        if (provider === 'google') {
          await signInWithPopup(auth, googleProvider);
          await loadAuthenticatedUser(auth.currentUser?.uid);
          return;
        }

        if (provider === 'email') {
          const cleanEmail = email?.trim();
          if (!cleanEmail || !password) {
            throw new Error('Email and password are required.');
          }

          if (createAccount) {
            await createUserWithEmailAndPassword(auth, cleanEmail, password);
          } else {
            await signInWithEmailAndPassword(auth, cleanEmail, password);
          }
          await loadAuthenticatedUser(auth.currentUser?.uid);
          return;
        }

        const fallbackName = provider === 'guest' ? name || 'Guest User' : email?.split('@')[0] || 'Demo User';
        setState(createDemoHouseholdState({
          uid: newLocalId('local-user'),
          name: fallbackName,
          email: email || 'guest@medhome.demo',
          age,
          role,
        }));
      },
      signOut: async () => {
        setError(null);
        setLoading(true);
        clearStoredDemoState();
        setState(initialState);

        try {
          if (auth.currentUser) {
            await firebaseSignOut(auth);
          }
        } finally {
          setLoading(false);
        }
      },
      resetPassword: async (email) => {
        const cleanEmail = email.trim();
        if (!cleanEmail) throw new Error('Enter your email address first.');
        await sendPasswordResetEmail(auth, cleanEmail);
      },
      switchHousehold: async (newHousehold) => {
        const index = state.user.households?.findIndex((name) => name === newHousehold) ?? -1;
        const nextHouseholdId = index >= 0 ? state.user.householdIds?.[index] : undefined;
        setState((current) => ({
          ...current,
          user: { ...current.user, household: newHousehold, householdId: nextHouseholdId || current.user.householdId },
          medicines: [],
          reminderLogs: [],
          caregivers: [],
        }));
        if (nextHouseholdId && !isLocalSession) {
          await setActiveHousehold(nextHouseholdId);
          await loadHouseholdData(nextHouseholdId);
        }
      },
      addHousehold: async (newHousehold) => {
        if (isLocalSession) {
          setState((current) => ({
            ...current,
            user: {
              ...current.user,
              household: newHousehold,
              householdId: newLocalId('local-household'),
              households: [...(current.user.households || []), newHousehold],
            },
          }));
          return;
        }

        const result = await createHousehold(newHousehold);
        const bundle = await fetchUserProfile();
        const appUser = userFromProfile(bundle.profile, result.household, bundle.households);
        setState((current) => ({
          ...current,
          user: appUser,
          members: bundle.familyMembers,
          medicines: [],
          reminderLogs: [],
        }));
      },
      addMedicine: async (medicine) => {
        const reminderTimes = medicine.reminderTimes.filter(Boolean);

        if (isLocalSession) {
          const id = newLocalId('med');
          const newMedicine: Medicine = { ...medicine, reminderTimes, id, image: medicine.image || medicineImage, householdId };
          const newReminders: ReminderLog[] = reminderTimes.map((time) => ({
            id: newLocalId('reminder'),
            householdId,
            medicineId: id,
            memberId: medicine.assignedToId,
            time,
            status: 'upcoming',
          }));
          setState((current) => ({
            ...current,
            medicines: [...current.medicines, newMedicine],
            reminderLogs: [...current.reminderLogs, ...newReminders],
          }));
          return;
        }

        if (!householdId) throw new Error('No active household selected.');
        const result = await createMedicine({ ...medicine, householdId, assignedToMemberId: medicine.assignedToId, reminderTimes });
        setState((current) => ({ ...current, medicines: [...current.medicines, result.medicine] }));
        await loadHouseholdData(householdId);
      },
      updateMedicine: async (id, medicine) => {
        if (isLocalSession) {
          setState((current) => ({ ...current, medicines: current.medicines.map((item) => item.id === id ? { ...item, ...medicine } : item) }));
          return;
        }

        const result = await updateMedicineRequest(id, medicine);
        setState((current) => ({ ...current, medicines: current.medicines.map((item) => item.id === id ? result.medicine : item) }));
      },
      deleteMedicine: async (id) => {
        if (isLocalSession) {
          setState((current) => ({
            ...current,
            medicines: current.medicines.filter((item) => item.id !== id),
            reminderLogs: current.reminderLogs.filter((item) => item.medicineId !== id),
          }));
          return;
        }

        await deleteMedicineRequest(id);
        setState((current) => ({
          ...current,
          medicines: current.medicines.filter((item) => item.id !== id),
          reminderLogs: current.reminderLogs.filter((item) => item.medicineId !== id),
        }));
      },
      addMember: async (member) => {
        const nextMember = {
          ...member,
          householdId,
          image: member.image || `https://ui-avatars.com/api/?name=${encodeURIComponent(member.name)}&background=0f766e&color=fff`,
        };

        if (isLocalSession) {
          setState((current) => ({ ...current, members: [...current.members, { ...nextMember, id: newLocalId('member') }] }));
          return;
        }

        const docRef = await addDoc(collection(db, 'members'), nextMember);
        setState((current) => ({ ...current, members: [...current.members, { ...nextMember, id: docRef.id }] }));
      },
      updateMember: async (id, member) => {
        if (isLocalSession) {
          setState((current) => ({ ...current, members: current.members.map((item) => item.id === id ? { ...item, ...member } : item) }));
          return;
        }

        await updateDoc(doc(db, 'members', id), member);
        setState((current) => ({ ...current, members: current.members.map((item) => item.id === id ? { ...item, ...member } : item) }));
      },
      addReminder: async (reminder) => {
        if (isLocalSession) {
          setState((current) => ({
            ...current,
            reminderLogs: [...current.reminderLogs, { ...reminder, id: newLocalId('reminder'), householdId, status: reminder.status || 'upcoming' }],
          }));
          return;
        }

        if (!householdId) throw new Error('No active household selected.');
        const result = await createReminder({ ...reminder, householdId, userId: state.user.uid });
        setState((current) => ({ ...current, reminderLogs: [...current.reminderLogs, result.reminder] }));
      },
      deleteReminder: async (id) => {
        if (isLocalSession) {
          setState((current) => ({ ...current, reminderLogs: current.reminderLogs.filter((item) => item.id !== id) }));
          return;
        }

        await deleteReminderRequest(id);
        setState((current) => ({ ...current, reminderLogs: current.reminderLogs.filter((item) => item.id !== id) }));
      },
      markDose: async (id, status) => {
        const takenAt = status === 'taken' ? new Date().toISOString() : undefined;

        if (isLocalSession) {
          setState((current) => ({
            ...current,
            medicines: current.medicines.map((medicine) => {
              const reminder = current.reminderLogs.find((item) => item.id === id);
              if (!reminder || reminder.medicineId !== medicine.id) return medicine;
              if (status === 'taken' && reminder.status !== 'taken') {
                return { ...medicine, quantity: Math.max(0, medicine.quantity - 1) };
              }
              if (reminder.status === 'taken' && status !== 'taken') {
                return { ...medicine, quantity: medicine.quantity + 1 };
              }
              return medicine;
            }),
            reminderLogs: current.reminderLogs.map((item) => item.id === id ? { ...item, status, takenAt } : item),
          }));
          return;
        }

        const result = await updateReminderRequest(id, { status, takenAt });
        setState((current) => ({
          ...current,
          medicines: result.medicine
            ? current.medicines.map((item) => item.id === result.medicine?.id ? result.medicine : item)
            : current.medicines,
          reminderLogs: current.reminderLogs.map((item) => item.id === id ? result.reminder : item),
        }));
      },
      addCaregiver: async (caregiver) => {
        if (isLocalSession) {
          setState((current) => ({ ...current, caregivers: [...current.caregivers, { ...caregiver, id: newLocalId('caregiver'), householdId, status: 'Invited' }] }));
          return;
        }

        if (!householdId) throw new Error('No active household selected.');
        const result = await createCaregiver({ ...caregiver, householdId, status: 'Invited' });
        setState((current) => ({ ...current, caregivers: [...current.caregivers, result.caregiver] }));
      },
      removeCaregiver: async (id) => {
        if (isLocalSession) {
          setState((current) => ({ ...current, caregivers: current.caregivers.filter((item) => item.id !== id) }));
          return;
        }

        await deleteCaregiverRequest(id);
        setState((current) => ({ ...current, caregivers: current.caregivers.filter((item) => item.id !== id) }));
      },
      getMember: (id) => state.members.find((member) => member.id === id),
    };
  }, [error, loadAuthenticatedUser, loadHouseholdData, loading, refreshHouseholdData, state]);

  useEffect(() => {
    if (!state.user.householdId || localProviders.has(state.user.authProvider)) return;

    let cancelled = false;

    async function loadSecondaryCollections() {
      try {
        const [membersSnapshot, caregiversSnapshot] = await Promise.all([
          getDocs(query(collection(db, 'members'), where('householdId', '==', state.user.householdId))),
          getDocs(query(collection(db, 'caregivers'), where('householdId', '==', state.user.householdId))),
        ]);

        if (cancelled) return;

        setState((current) => ({
          ...current,
          members: membersSnapshot.docs.map((item) => ({ id: item.id, ...item.data() } as FamilyMember)),
          caregivers: caregiversSnapshot.docs.map((item) => ({ id: item.id, ...item.data() } as Caregiver)),
        }));
      } catch (secondaryError) {
        setError(secondaryError instanceof Error ? secondaryError.message : 'Failed to load household members.');
      }
    }

    loadSecondaryCollections();

    return () => {
      cancelled = true;
    };
  }, [state.user.authProvider, state.user.householdId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 grid place-items-center text-sm font-medium text-slate-600">
        Loading MedHome...
      </div>
    );
  }

  return (
    <AppContext.Provider value={value}>
      {error && (
        <div className="fixed left-1/2 top-4 z-50 -translate-x-1/2 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm font-medium text-red-700 shadow-sm">
          {error}
        </div>
      )}
      {children}
    </AppContext.Provider>
  );
}

export function useAppStore() {
  const context = useContext(AppContext);
  if (!context) throw new Error('useAppStore must be used inside AppProvider');
  return context;
}
