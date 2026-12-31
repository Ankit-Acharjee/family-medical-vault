// Loaded only by the access browser tests.
import { createRoot } from 'react-dom/client';
import { PatientPicker, PatientProvider } from '../patients';
import { FamilyAccessPanel } from './index';
import { ReauthHost } from '../../lib/reauth';
export function mount() {
  document.body.innerHTML = '<div id="access-test-root"></div>';
  createRoot(document.getElementById('access-test-root')!).render(
    <PatientProvider sessionKey="fixture">
      <PatientPicker />
      <FamilyAccessPanel />
      <ReauthHost />
    </PatientProvider>,
  );
}
