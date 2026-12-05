import { Link } from "react-router";
import { cn } from '@/lib/utils';
import { productLogo, productName } from '@/lib/product-brand';

const FullLogo = ({ alwaysShowName = false }: { alwaysShowName?: boolean }) => {
  return (
    <Link to="/" className="flex items-center gap-2" aria-label={`${productName}首页`}>
      <img src={productLogo} alt="" width={28} height={28} className="size-7 shrink-0" />
      <span className={cn("whitespace-nowrap text-base font-semibold group-data-[state=collapsed]:hidden",
        !alwaysShowName && "hidden lg:inline")}>{productName}</span>
    </Link>

  );
};

export default FullLogo;
