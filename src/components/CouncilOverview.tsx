import React, { useEffect, useState } from 'react';
import type { Council, PortalUser, Unit } from '../types/portal';
import { UnitWorkspace } from './UnitWorkspace';

interface CouncilOverviewProps {
  council: Council;
  councils: Council[];
  allUnits: Unit[];
  currentUser: PortalUser;
  onDataChanged?: () => void;
}

export const CouncilOverview: React.FC<CouncilOverviewProps> = ({
  council,
  councils,
  allUnits,
  currentUser,
  onDataChanged,
}) => {
  const councilUnits = allUnits.filter((u) => u.council_id === council.id);
  const [selectedUnitId, setSelectedUnitId] = useState<string>(councilUnits[0]?.id || '');

  useEffect(() => {
    const first = allUnits.find((u) => u.council_id === council.id);
    setSelectedUnitId(first?.id || '');
  }, [council.id, allUnits]);

  const activeUnit = councilUnits.find((u) => u.id === selectedUnitId) || councilUnits[0];

  return (
    <div className="space-y-6">
      <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-6">
        <div className="text-xs text-[#D1D5DB] mb-1">{council.chair_role_title}</div>
        <h2 className="font-serif text-3xl font-semibold text-white">{council.name}</h2>
        <p className="text-sm text-[#B8BDC7] mt-1">{council.description}</p>

        <div className="mt-5 flex flex-wrap gap-2">
          {councilUnits.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => setSelectedUnitId(u.id)}
              className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                activeUnit?.id === u.id
                  ? 'bg-[#EAECEF] border-white text-[#09080C] font-semibold'
                  : 'bg-[#070609] border-[#C4C9D4]/25 text-[#D1D5DB] hover:border-white/60 hover:text-white'
              }`}
            >
              {u.name}
            </button>
          ))}
        </div>
      </div>

      {activeUnit ? (
        <UnitWorkspace
          unit={activeUnit}
          councils={councils}
          units={allUnits}
          currentUser={currentUser}
          readOnly={currentUser.scope !== 'top_executive'}
          onDataChanged={onDataChanged}
        />
      ) : (
        <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#9CA3AF]">
          Bu kurula bağlı birim bulunmamaktadır.
        </div>
      )}
    </div>
  );
};
