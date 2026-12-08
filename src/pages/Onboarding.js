import React, { useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { usePets } from '../context/PetContext';
import TeamJoinCreateForm from '../components/TeamJoinCreateForm';
import { LogoMark, Icon } from '../ui';
import { ThemePresets } from '../components/ThemePicker';
import './Auth.css';

// After sign-up (or for anyone with no organization): create one, or join with a code.
// Picking a team inside it comes next, in the app (TeamPickGate).
export default function Onboarding() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const { refreshTeams, switchTeam } = useTeam();
  const { refresh: refreshLevels } = usePets();
  const invite = params.get('invite') || '';
  // Step 1: pick a look (applies live). Step 2: create or join an organization.
  const [step, setStep] = useState('look');

  const handleDone = async (team) => {
    await refreshTeams();
    await refreshLevels();
    switchTeam(team.id);
    navigate('/dashboard');
  };

  const handleSignOut = async () => {
    await signOut();
    navigate('/login');
  };

  if (step === 'look') {
    return (
      <div className="au-page">
        <div className="au-card au-card-wide au-card-themes anim-fade">
          <div className="au-logo" aria-hidden="true"><LogoMark size={19} /></div>
          <h1 className="au-title">Pick your look</h1>
          <p className="au-sub">Choose a theme to start with. You can change it, or build and save your own, any time in Settings › Appearance.</p>
          <div style={{ marginTop: 22 }}>
            <ThemePresets />
          </div>
          <div className="au-steps-foot">
            <span className="au-step-dots" aria-label="Step 1 of 2"><i className="is-on" /><i /></span>
            <button type="button" className="btn btn-primary" onClick={() => setStep('org')}>
              Continue<Icon name="arrowRight" size={15} />
            </button>
          </div>
        </div>
        <div className="au-below">
          Signed in as <span className="mono">{user?.email}</span> ·{' '}
          <button type="button" className="au-link" onClick={handleSignOut}>Sign out</button>
        </div>
      </div>
    );
  }

  return (
    <div className="au-page">
      <div className="au-card au-card-wide anim-fade">
        <button type="button" className="au-back" onClick={() => setStep('look')}><Icon name="chevronLeft" size={14} />Theme</button>
        <div className="au-logo" aria-hidden="true"><LogoMark size={19} /></div>
        <h1 className="au-title">{invite ? 'Join your organization' : 'Set up your organization'}</h1>
        <p className="au-sub">
          {invite
            ? 'Your invite code is filled in — join to get started.'
            : 'Everything in TaskFlow lives in an organization. Start one, or join with an invite code.'}
        </p>
        <div style={{ marginTop: 26 }}>
          <TeamJoinCreateForm defaultCode={invite} onDone={handleDone} />
        </div>
      </div>
      <div className="au-below">
        Signed in as <span className="mono">{user?.email}</span> ·{' '}
        <button type="button" className="au-link" onClick={handleSignOut}>Sign out</button>
      </div>
    </div>
  );
}
