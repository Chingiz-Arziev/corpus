import { QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { AuthGate } from '@/features/auth/AuthGate';
import { CatalogPage } from '@/features/catalog/CatalogPage';
import { DatasetPage } from '@/features/dataset/DatasetPage';
import { LibraryPage } from '@/features/library/LibraryPage';
import { ProfilePage } from '@/features/profile/ProfilePage';
import { SellPage } from '@/features/sell/SellPage';
import { queryClient } from '@/shared/api/query-client';
import { ToastProvider } from '@/shared/ui/Toast';
import { AppShell, FullScreenLoader } from './AppShell';

// Screens most visitors never open are loaded on demand.
const NewListingPage = lazy(() => import('@/features/sell/NewListingPage'));
const ListingEditorPage = lazy(() => import('@/features/sell/ListingEditorPage'));
const AdminPage = lazy(() => import('@/features/admin/AdminPage'));

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <AuthGate>
            <Suspense fallback={<FullScreenLoader />}>
              <Routes>
                <Route element={<AppShell />}>
                  <Route index element={<CatalogPage />} />
                  <Route path="library" element={<LibraryPage />} />
                  <Route path="sell" element={<SellPage />} />
                  <Route path="profile" element={<ProfilePage />} />
                  <Route path="admin" element={<AdminPage />} />
                </Route>
                <Route path="datasets/:id" element={<DatasetPage />} />
                <Route path="sell/new" element={<NewListingPage />} />
                <Route path="sell/:id" element={<ListingEditorPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </AuthGate>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}
