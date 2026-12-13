import { useProposalBrand } from './ProposalBrandContext';
import { proposalDocumentPrimitives, proposalDocumentBand } from '@crm/back/contracts/proposal-document-colors';
import React from 'react';
import type { Deal } from '@crm/back/contracts/deal';
import type { BillingOverride } from '@/hooks/useProposalEditorState';
import { ProposalInvestmentTable, ProposalInvestmentOptionals } from './ProposalInvestmentComponents';
import { buildProposalDisplayGroups } from '@crm/back/contracts/proposalDisplayValues';
import { sortProductsHierarchically } from '@crm/back/contracts/productSorting';
import {
    buildInvestmentBillingGroups,
    chunkOptionalProducts,
    deduplicateProductDisplayNames,
    extractUniqueProductNames,
    formatInvestmentCnpj,
    resolveDistributorBillingDisplay,
    type DistributorWithBranches,
    type ProposalInvestmentConfig,
} from './proposalInvestmentHelpers';

interface ProposalInvestmentPageProps {
    deal: Deal;
    distributors?: DistributorWithBranches[];
    config?: ProposalInvestmentConfig;
    simplifiedProductNames?: Record<string, string>;
    billingOverrides?: Record<string, BillingOverride>;
    themePrimary?: string;
    themeAccent?: string;
    layout?: 'portrait' | 'landscape';
}

export function ProposalInvestmentPage({
    deal,
    distributors = [],
    config,
    simplifiedProductNames = {},
    billingOverrides = {},
    themePrimary,
    themeAccent,
    layout = 'portrait',
}: ProposalInvestmentPageProps) {
    const brand = useProposalBrand();
    const primaryColor = themePrimary || proposalDocumentPrimitives.defaultPrimary;
    const accentColor = themeAccent || proposalDocumentPrimitives.defaultAccent;

    const isLandscape = layout === 'landscape';
    const width = isLandscape ? '297mm' : '210mm';
    const height = isLandscape ? '167mm' : '293mm';

    // Investment page shows ALL products regardless of visibility flag
    const products = sortProductsHierarchically(deal.deal_products || []);
    const mainProducts = products.filter((p) => !p.is_optional);
    const optionalProducts = products.filter((p) => p.is_optional);
    const investmentGroups = buildProposalDisplayGroups(mainProducts);
    const groups = buildInvestmentBillingGroups(mainProducts, distributors);

    const showBilling = config?.showBillingInfo !== false;
    const hasOptionals = optionalProducts.length > 0;
    const optionalChunks = chunkOptionalProducts(optionalProducts, isLandscape);
    const totalOptionalPages = optionalChunks.length;

    return (
        <div className="proposal-investment-multi-page">
            {/* Investment Page */}
            <div
                className="proposal-investment-page"
                data-proposal-page="true"
                style={{
                    width,
                    minHeight: height,
                    backgroundColor: proposalDocumentPrimitives.paperWhite,
                    display: 'flex',
                    flexDirection: 'column',
                    position: 'relative',
                    fontFamily: "'Inter', system-ui, sans-serif",
                    color: primaryColor,
                    marginBottom: '40px',
                    paddingBottom: isLandscape ? '20px' : '40px',
                }}
            >
                <div style={{ position: 'absolute', top: 0, right: 0, width: '100%', height: '6px', background: proposalDocumentBand(accentColor, primaryColor) }} />

                <div style={{ padding: isLandscape ? '25px 80px 15px 80px' : '40px 80px 20px 80px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: isLandscape ? '15px' : '20px' }}>
                        <img src={brand.logoUrl} alt={brand.name} style={{ height: '42px' }} />
                    </div>
                    <h1 style={{ fontSize: '32px', fontWeight: '800', color: primaryColor, marginBottom: '8px', letterSpacing: '-1px' }}>
                        Estrutura de <span style={{ color: accentColor }}>Investimento</span>
                    </h1>
                    <div style={{ width: '40px', height: '4px', backgroundColor: accentColor, borderRadius: '2px', marginBottom: '16px' }} />
                </div>

                {investmentGroups.map((group) => (
                    <ProposalInvestmentTable
                        key={group.pricingModel}
                        group={group}
                        simplifiedProductNames={simplifiedProductNames}
                        themePrimary={primaryColor}
                        themeAccent={accentColor}
                    />
                ))}

                {/* Separate billing info section */}
                {showBilling && !config?.isPriceStudy && groups.some((g) => g.distributor || g.type === 'reseller') && (
                    <div style={{ padding: '0 80px', marginTop: '32px' }}>
                        <div style={{
                            fontSize: '11px',
                            fontWeight: '800',
                            color: proposalDocumentPrimitives.slate500,
                            textTransform: 'uppercase',
                            letterSpacing: '1px',
                            marginBottom: '12px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                        }}>
                            <div style={{ width: '3px', height: '12px', backgroundColor: accentColor, borderRadius: '2px' }} />
                            Informações de Faturamento
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            {groups.map((group, gIdx) => (
                                <GroupBillingInfo
                                    key={gIdx}
                                    type={group.type}
                                    distributor={group.distributor}
                                    productNames={extractUniqueProductNames(group.products, simplifiedProductNames)}
                                    billingOverrides={billingOverrides}
                                    themePrimary={primaryColor}
                                    themeAccent={accentColor}
                                    displayCnpjOverride={group.distributorCnpj}
                                />
                            ))}
                        </div>
                    </div>
                )}

                {config?.isPriceStudy && (
                    <div style={{ padding: '0 80px', marginTop: '10px' }}>
                        <PriceStudySection themePrimary={primaryColor} />
                    </div>
                )}

                <div style={{ marginTop: 'auto', paddingTop: '20px', display: 'flex', justifyContent: 'center', borderTop: `1px solid ${proposalDocumentPrimitives.slate100}`, color: proposalDocumentPrimitives.gray400, fontSize: '11px', paddingBottom: '20px' }}>
                    {brand.name} - Resumo de Investimento
                </div>
            </div>

            {/* Optionals Page(s) */}
            {optionalChunks.map((chunk, index) => (
                <div
                    key={`opt-${index}`}
                    className="proposal-investment-page"
                    data-proposal-page="true"
                    style={{
                        width,
                        height,
                        backgroundColor: proposalDocumentPrimitives.paperWhite,
                        display: 'flex',
                        flexDirection: 'column',
                        position: 'relative',
                        overflow: 'hidden',
                        fontFamily: "'Inter', system-ui, sans-serif",
                        color: primaryColor,
                        marginBottom: '40px',
                    }}
                >
                    <div style={{ position: 'absolute', top: 0, right: 0, width: '100%', height: '6px', background: proposalDocumentBand(accentColor, primaryColor) }} />
                    <div style={{ padding: isLandscape ? '25px 80px 10px 80px' : '40px 80px 10px 80px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: isLandscape ? '15px' : '20px' }}>
                            <img src={brand.logoUrl} alt={brand.name} style={{ height: '42px' }} />
                        </div>
                        <h2 style={{ fontSize: '24px', fontWeight: '800', color: primaryColor, marginBottom: '8px' }}>
                            Condições de <span style={{ color: accentColor }}>Pagamento</span>
                            {totalOptionalPages > 1 && <span style={{ fontSize: '16px', color: proposalDocumentPrimitives.slate500, marginLeft: '12px', fontWeight: '400' }}>({index + 1}/{totalOptionalPages})</span>}
                        </h2>
                        <div style={{ width: '30px', height: '3px', backgroundColor: accentColor, borderRadius: '2px', marginBottom: '12px' }} />
                    </div>

                    <ProposalInvestmentOptionals
                        optionalProducts={optionalProducts}
                        rootProducts={chunk}
                        simplifiedProductNames={simplifiedProductNames}
                        themePrimary={primaryColor}
                        themeAccent={accentColor}
                    />

                    {index === totalOptionalPages - 1 && (
                        <>
                            {showBilling && !config?.isPriceStudy && (
                                <div style={{ padding: '0 80px', marginTop: '10px' }}>
                                    <GroupBillingInfo
                                        type="reseller"
                                        themePrimary={primaryColor}
                                        themeAccent={accentColor}
                                        productNames={extractUniqueProductNames(
                                            optionalProducts.filter((p) => p.billing_type === 'direct' || !p.billing_type),
                                            simplifiedProductNames,
                                        )}
                                    />
                                </div>
                            )}
                            {config?.isPriceStudy && (
                                <div style={{ padding: '0 80px', marginTop: '10px' }}>
                                    <PriceStudySection themePrimary={primaryColor} />
                                </div>
                            )}
                        </>
                    )}

                    <div style={{ marginTop: 'auto', paddingTop: '20px', display: 'flex', justifyContent: 'center', borderTop: `1px solid ${proposalDocumentPrimitives.slate100}`, color: proposalDocumentPrimitives.gray400, fontSize: '11px', paddingBottom: '40px' }}>
                        {brand.name} - Condições Comerciais {totalOptionalPages > 1 ? `(${index + 1})` : ''}
                    </div>
                </div>
            ))}

            {!hasOptionals && showBilling && groups.length === 0 && (
                <div
                    className="proposal-investment-page"
                    data-proposal-page="true"
                    style={{
                        width,
                        height,
                        backgroundColor: proposalDocumentPrimitives.paperWhite,
                        display: 'flex',
                        flexDirection: 'column',
                        position: 'relative',
                        overflow: 'hidden',
                        fontFamily: "'Inter', system-ui, sans-serif",
                        color: primaryColor,
                        marginBottom: '40px',
                    }}
                >
                    <div style={{ position: 'absolute', top: 0, right: 0, width: '100%', height: '6px', background: proposalDocumentBand(accentColor, primaryColor) }} />
                    <div style={{ padding: isLandscape ? '30px 80px 20px 80px' : '60px 80px 20px 80px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: isLandscape ? '15px' : '30px' }}>
                            <img src={brand.logoUrl} alt={brand.name} style={{ height: '42px' }} />
                        </div>
                        <h2 style={{ fontSize: '24px', fontWeight: '800', color: primaryColor, marginBottom: '8px' }}>Condições de <span style={{ color: accentColor }}>Pagamento</span></h2>
                        <div style={{ width: '30px', height: '3px', backgroundColor: accentColor, borderRadius: '2px', marginBottom: '16px' }} />
                    </div>

                    {!config?.isPriceStudy && (
                        <div style={{ padding: '0 80px', marginTop: '10px' }}>
                            <GroupBillingInfo
                                type="reseller"
                                themePrimary={primaryColor}
                                themeAccent={accentColor}
                                displayCnpjOverride={products.find((p) => p.distributor_cnpj && p.distributor_cnpj.length > 5)?.distributor_cnpj}
                                productNames={extractUniqueProductNames(products, simplifiedProductNames)}
                            />
                        </div>
                    )}

                    <div style={{ marginTop: 'auto', paddingTop: '20px', display: 'flex', justifyContent: 'center', borderTop: `1px solid ${proposalDocumentPrimitives.slate100}`, color: proposalDocumentPrimitives.gray400, fontSize: '11px', paddingBottom: '40px' }}>
                        {brand.name} - Condições Comerciais
                    </div>
                </div>
            )}
        </div>
    );
}

interface GroupBillingInfoProps {
    type: 'reseller' | 'direct';
    distributor?: DistributorWithBranches;
    productNames?: string[];
    billingOverrides?: Record<string, BillingOverride>;
    themePrimary?: string;
    themeAccent?: string;
    displayCnpjOverride?: string;
}

function GroupBillingInfo({
    type,
    distributor,
    productNames = [],
    billingOverrides = {},
    themePrimary,
    themeAccent,
    displayCnpjOverride,
}: GroupBillingInfoProps) {
    const brand = useProposalBrand();
    const primaryColor = themePrimary || proposalDocumentPrimitives.defaultPrimary;
    const accentColor = themeAccent || proposalDocumentPrimitives.defaultAccent;
    const deduplicatedNames = React.useMemo(() => deduplicateProductDisplayNames(productNames), [productNames]);

    const productList = deduplicatedNames.length > 0 ? (
        <div style={{ marginTop: '10px', padding: '8px 12px', backgroundColor: proposalDocumentPrimitives.slate100, borderRadius: '8px' }}>
            <div style={{ fontSize: '9px', fontWeight: '700', color: proposalDocumentPrimitives.slate500, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '4px' }}>
                Produtos neste faturamento:
            </div>
            <div style={{ fontSize: '11px', color: primaryColor, fontWeight: '600', lineHeight: '1.6' }}>
                {deduplicatedNames.join(' • ')}
            </div>
        </div>
    ) : null;

    if (type === 'reseller') {
        return (
            <div style={{
                border: `1px solid ${proposalDocumentPrimitives.slate200}`,
                borderRadius: '12px',
                padding: '20px',
                backgroundColor: proposalDocumentPrimitives.slate50,
                position: 'relative',
                overflow: 'hidden',
                width: '100%',
                boxShadow: '0 2px 4px rgba(0,0,0,0.02)',
            }}>
                <div style={{ position: 'absolute', top: 0, left: 0, height: '100%', width: '4px', backgroundColor: proposalDocumentPrimitives.slate500 }} />
                <div style={{ fontSize: '10px', fontWeight: '800', color: proposalDocumentPrimitives.slate500, marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Faturamento Direto</div>
                <div style={{ fontSize: '14px', color: primaryColor, fontWeight: '800' }}>{brand.name}</div>
                <div style={{ display: 'flex', gap: '20px', marginTop: '10px', fontSize: '11px', color: proposalDocumentPrimitives.slate600 }}>
                    <div><span style={{ fontWeight: '700', color: primaryColor }}>CNPJ:</span> {formatInvestmentCnpj(displayCnpjOverride || brand.cnpj)}</div>
                    <div><span style={{ fontWeight: '700', color: primaryColor }}>IE:</span> Isento</div>
                </div>
                {productList}
            </div>
        );
    }

    if (distributor) {
        const { displayCnpj, displayName, displayTerms } = resolveDistributorBillingDisplay(
            distributor,
            billingOverrides,
            displayCnpjOverride,
        );
        return (
            <div style={{
                border: `1px solid ${proposalDocumentPrimitives.rose200}`,
                borderRadius: '16px',
                padding: '24px',
                backgroundColor: proposalDocumentPrimitives.paperWhite,
                position: 'relative',
                overflow: 'hidden',
                boxShadow: '0 10px 15px -3px rgba(227, 24, 55, 0.05)',
                width: '100%',
            }}>
                <div style={{ position: 'absolute', top: 0, left: 0, height: '100%', width: '6px', backgroundColor: accentColor }} />
                <div style={{ fontSize: '10px', fontWeight: '900', color: accentColor, marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '1px' }}>Faturamento Direto</div>
                <div style={{ fontSize: '18px', color: primaryColor, fontWeight: '800', marginBottom: '4px' }}>{displayName}</div>
                <div style={{ fontSize: '12px', color: proposalDocumentPrimitives.slate500, marginBottom: '12px' }}>
                    <span style={{ fontWeight: '600' }}>CNPJ:</span> {formatInvestmentCnpj(displayCnpj)}
                </div>
                {productList}
                {displayTerms && (
                    <div style={{ padding: '20px', backgroundColor: proposalDocumentPrimitives.rose50, borderRadius: '12px', border: `1px solid ${proposalDocumentPrimitives.rose200}`, marginTop: '12px' }}>
                        <span style={{ textTransform: 'uppercase', fontSize: '10px', fontWeight: '900', color: accentColor, display: 'block', marginBottom: '12px', letterSpacing: '0.5px' }}>
                            Condições e Prazos de Pagamento:
                        </span>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            {displayTerms.split(';').map((part: string, pIdx: number) => {
                                if (!part.trim()) return null;
                                return (
                                    <div key={pIdx} style={{ display: 'flex', gap: '10px', fontSize: '11px', color: proposalDocumentPrimitives.rose800, lineHeight: '1.6', fontWeight: '600' }}>
                                        <div style={{ color: accentColor, fontSize: '14px', marginTop: '-2px' }}>•</div>
                                        <div style={{ flex: 1 }}>{part.trim()}</div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>
        );
    }

    return null;
}

function PriceStudySection({ themePrimary }: { themePrimary?: string }) {
    const primaryColor = themePrimary || proposalDocumentPrimitives.defaultPrimary;
    return (
        <div style={{ marginTop: '20px' }}>
            <h3 style={{ fontSize: '14px', fontWeight: '700', color: primaryColor, marginBottom: '10px', textTransform: 'uppercase' }}>
                Estudo de Preços
            </h3>
            <div style={{ backgroundColor: proposalDocumentPrimitives.amber50, border: `1px solid ${proposalDocumentPrimitives.amber100}`, borderRadius: '8px', padding: '16px', fontSize: '12px', color: proposalDocumentPrimitives.amber800, lineHeight: '1.5' }}>
                <div style={{ fontWeight: 'bold', marginBottom: '4px' }}>Validade da Estimativa</div>
                Este estudo tem validade até o dia <strong>25 de março de 2025</strong>, devido às constantes atualizações de preços por parte dos fabricantes nesse momento do mercado.
            </div>
        </div>
    );
}
