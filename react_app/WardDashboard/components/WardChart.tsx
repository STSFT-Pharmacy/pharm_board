import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { ChartContainer, ChartTooltipContent, chartColor } from "./ui/chart";

export function WardChart({ title, data, color }: { title: string; data: { name: string; value: number }[]; color: string }) {
    return (
        <Card className="md:col-span-2">
            <CardHeader>
                <CardTitle>{title}</CardTitle>
            </CardHeader>
            <CardContent>
                <ChartContainer config={{ value: { label: "Patients", color } }}>
                    <BarChart data={data}>
                        <CartesianGrid vertical={false} />
                        <XAxis dataKey="name" interval={0} angle={-45} textAnchor="end" height={60} tickLine={false} />
                        <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                        <Tooltip content={<ChartTooltipContent />} cursor={{ fill: "rgba(100,116,139,0.1)" }} />
                        <Bar dataKey="value" fill={chartColor("value")} radius={[4, 4, 0, 0]} />
                    </BarChart>
                </ChartContainer>
            </CardContent>
        </Card>
    );
}
