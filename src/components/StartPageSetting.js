import React, { useState } from 'react';
import { useProjects } from '../lib/projects';
import { START_PAGES, getStartPage, setStartPage } from '../lib/startPage';
import { Icon, Menu, MenuItem, MenuLabel, MenuSep, useMenu, toast } from '../ui';

// Settings → Account: the page TaskFlow opens on.
export default function StartPageSetting() {
  const { projects } = useProjects();
  const menu = useMenu();
  const [value, setValue] = useState(getStartPage);

  const projectPages = projects.flatMap(p => [
    { path: `/projects/${p.id}/home`, label: `${p.name} · Home`, icon: 'folder' },
    { path: `/projects/${p.id}/list`, label: `${p.name} · List`, icon: 'folder' },
    { path: `/projects/${p.id}/board`, label: `${p.name} · Board`, icon: 'folder' },
  ]);
  const all = [...START_PAGES, ...projectPages];
  const current = all.find(x => x.path === value) || START_PAGES[0];

  const pick = (x) => {
    setStartPage(x.path);
    setValue(x.path);
    toast(`TaskFlow will open on ${x.label}`, { icon: 'check' });
  };

  return (
    <>
      <button ref={menu.anchorRef} type="button" className="btn" onClick={menu.toggle}>
        <Icon name={current.icon} size={14} />{current.label}<Icon name="chevronDown" size={12} />
      </button>
      <Menu {...menu.props} align="end" width={260}>
        <MenuLabel>Pages</MenuLabel>
        {START_PAGES.map(x => (
          <MenuItem key={x.path} icon={x.icon} checked={value === x.path} onClick={() => pick(x)}>
            {x.label}{x.desc && <span className="t-3"> · {x.desc}</span>}
          </MenuItem>
        ))}
        {projectPages.length > 0 && <><MenuSep /><MenuLabel>A project</MenuLabel></>}
        <div style={{ maxHeight: 260, overflowY: 'auto' }}>
          {projectPages.map(x => (
            <MenuItem key={x.path} icon={x.icon} checked={value === x.path} onClick={() => pick(x)}>{x.label}</MenuItem>
          ))}
        </div>
      </Menu>
    </>
  );
}
