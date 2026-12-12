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
      <div className="border border-[#2A2229] bg-[#110F14] rounded-xl p-6">
        <div className="text-xs text-[#C8A45D] mb-1">{council.chair_role_title}</div>
        <h2 className="font-serif text-3xl font-semibold text-[#F8F3EA]">{council.name}</h2>
        <p className="text-sm text-[#A89F97] mt-1">{council.description}</p>

        <div className="mt-5 flex flex-wrap gap-2">
          {councilUnits.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => setSelectedUnitId(u.id)}
              className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                activeUnit?.id === u.id
                  ? 'bg-[#7C1D30] border-[#C8A45D]/50 text-[#F8F3EA]'
                  : 'bg-[#09080A] border-[#261F27] text-[#BFB5AC] hover:border-[#C8A45D]/40'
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
        <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-8 text-center text-sm text-[#8E847C]">
          Bu kurula bağlı birim bulunmamaktadır.
        </div>
      )}
    </div>
  );
};
