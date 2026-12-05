

import { useState, useMemo } from "react";
import { Component, Search as SearchIcon } from 'lucide-react';

import SimpleBar from "simplebar-react";
import type { MenuItem, ChildItem } from "../../vertical/sidebar/sidebaritems";
import { managementMenu } from "../../vertical/sidebar/management-menu";


import { Input } from "@/components/ui/input";
import { Link, useNavigate } from "react-router";
import { useLanguage } from "src/context/language/LanguageContext";

function Search() {
  return <DashboardSearch menu={managementMenu} />;
}

  // 🔍 Recursive search through menu
  const searchItems = (items: (MenuItem | ChildItem)[], q: string) => {
    let results: { name: string; url: string }[] = [];

    items.forEach((item) => {
      // If match found
      if (
        item.name &&
        item.url &&
        item.name.toLowerCase().includes(q.toLowerCase())
      ) {
        results.push({
          name: item.name,
          url: item.url,
        });
      }

      // Search deeper children
      if (item.items) {
        results = [...results, ...searchItems(item.items, q)];
      }
    });

    return results;
  };

export function DashboardSearch({ menu }: { menu: MenuItem[] }) {
  const [query, setQuery] = useState("");
  const { t } = useLanguage();
  const navigate = useNavigate();

  // Memoize filtered results
  const results = useMemo(() => {
    if (!query.trim()) return [];
    return searchItems(menu, query);
  }, [query, menu]);

  return (
    <div className="relative w-full">
      <div className="relative mx-auto flex w-full items-center">
        <SearchIcon size={16}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label={t("Search....")}
          placeholder={t("Search....")}
          className="rounded-lg pl-10!"
          required
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setQuery('');
            if (event.key === 'Enter' && results[0]) {
              void navigate(results[0].url);
              setQuery('');
            }
          }}
        />
      </div>
      <div
        className={`absolute w-full bg-card rounded-md top-11 z-10 start-0 shadow-md border border-border ${query ? "block" : "hidden"
          }`}
      >
        <SimpleBar className="h-72 p-4 custom-scroll">
          {results.length ? (
            results.map((item, i) => (
              <Link
                key={i}
                to={item.url}
                onClick={() => setQuery("")}
                className="  p-2 mb-1.5 last:mb-0 flex items-center bg-input/30 gap-2 text-sm font-medium rounded-md hover:bg-primary/5 hover:text-primary w-full overflow-hidden"
              >
                <div className="flex items-center">
                  <Component width={18} height={18} />
                  <div className="ps-3">
                    <h5 className="mb-1 text-sm group-hover/link:text-primary">
                      {t(item.name)}
                    </h5>
                  </div>
                </div>
              </Link>
            ))
          ) : (
            <div className="flex items-center justify-center h-full">
              <h1 className="text-medium font-medium ">
                {t("No Components Found!")}
              </h1>
            </div>
          )}
        </SimpleBar>
      </div>
    </div>
  );
}

export default Search;
