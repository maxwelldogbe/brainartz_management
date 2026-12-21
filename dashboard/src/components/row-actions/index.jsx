import { useState } from 'react';

import Menu from '@mui/material/Menu';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import MenuItem from '@mui/material/MenuItem';
import IconButton from '@mui/material/IconButton';

import { Iconify } from 'src/components/iconify';

// ----------------------------------------------------------------------
// Row actions for lists and tables: the first `inline` actions show as small icon
// buttons with tooltips; the rest go in a "..." overflow menu. Destructive actions
// (color: 'error') always go in the menu, so they are never one stray tap away.
//
//   <RowActions actions={[{ label: 'Mark completed', icon: '...', onClick }, ...]} />

export function RowActions({ actions = [], inline = 1 }) {
  const [anchorEl, setAnchorEl] = useState(null);
  const visible = actions.filter((a) => a && !a.hidden);
  const safe = visible.filter((a) => a.color !== 'error');
  const inlineActions = safe.slice(0, inline);
  const menuActions = visible.filter((a) => !inlineActions.includes(a));

  return (
    <Stack direction="row" spacing={0.5} alignItems="center" justifyContent="flex-end">
      {inlineActions.map((action) => (
        <Tooltip key={action.label} title={action.label}>
          <span>
            <IconButton
              size="small"
              color={action.color || 'default'}
              onClick={action.onClick}
              disabled={action.disabled}
              aria-label={action.label}
            >
              <Iconify icon={action.icon} />
            </IconButton>
          </span>
        </Tooltip>
      ))}

      {menuActions.length > 0 && (
        <>
          <Tooltip title="More actions">
            <IconButton size="small" aria-label="More actions" onClick={(e) => setAnchorEl(e.currentTarget)}>
              <Iconify icon="eva:more-vertical-fill" />
            </IconButton>
          </Tooltip>
          <Menu
            anchorEl={anchorEl}
            open={!!anchorEl}
            onClose={() => setAnchorEl(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
          >
            {menuActions.map((action) => (
              <MenuItem
                key={action.label}
                disabled={action.disabled}
                onClick={() => {
                  setAnchorEl(null);
                  action.onClick?.();
                }}
                sx={{ gap: 1, ...(action.color === 'error' && { color: 'error.main' }) }}
              >
                <Iconify icon={action.icon} width={18} />
                {action.label}
              </MenuItem>
            ))}
          </Menu>
        </>
      )}
    </Stack>
  );
}
